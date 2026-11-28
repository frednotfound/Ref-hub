import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Check, ExternalLink, FileText, Globe, Loader2, Quote } from 'lucide-react';
import { citeNarrative, citeParenthetical } from '../lib/apa';
import { copyText } from '../lib/clipboard';
import { linkOf } from '../lib/exporters';
import { getThumbnailUrl } from '../lib/thumbnail';
import { authorFullName, cx, normalizeDoi, parseAuthorName } from '../lib/util';
import { useLibrary } from '../store/library';
import { useToast } from '../store/toast';
import type { Author, Lang, Reference } from '../types';
import { InlineEditableText } from './InlineEditableText';
import { AbstractSection, Attachments, UrlField } from './InfoSections';
import { TagPicker } from './TagPicker';
import { CloudThumb } from './CloudThumb';
import { TYPE_LABEL } from './ReferenceCard';
import { StatusSegment } from './ui';

export interface ProgressStats {
  total: number;
  unread: number;
  reading: number;
  cited: number;
}

interface Props {
  r: Reference | null;
  stats: ProgressStats;
  onOpen: (refId: string) => void;
  /** 點標籤時搜尋該標籤 */
  onTagClick?: (tag: string) => void;
}

/* ----------------------------- 自動存檔提示 ----------------------------- */

type SaveState = 'idle' | 'saving' | 'saved';

function useSaveIndicator() {
  const [state, setState] = useState<SaveState>('idle');
  const [visible, setVisible] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const track = useCallback(async (job: Promise<boolean>) => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    setState('saving');
    setVisible(true);
    const ok = await job;
    if (!ok) {
      setVisible(false);
      return;
    }
    setState('saved');
    hideTimer.current = setTimeout(() => setVisible(false), 1500);
  }, []);

  useEffect(() => () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
  }, []);

  return { state, visible, track };
}

/* ----------------------------- 作者字串轉換 ----------------------------- */

function authorsToText(authors: Author[], lang: Lang): string {
  if (lang === 'zh') return authors.map((a) => authorFullName(a, 'zh')).join('、');
  return authors.map((a) => (a.given ? `${a.family}, ${a.given}` : a.family)).join('; ');
}

function textToAuthors(text: string): Author[] {
  return text
    .split(/[;；、\n]+/)
    .map((s) => parseAuthorName(s))
    .filter((a) => a.family || a.given);
}

/* ----------------------------- PDF 縮圖 ----------------------------- */

function PdfThumbnail({ refId, version, onOpen }: { refId: string; version: number; onOpen: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'none'>('loading');

  useEffect(() => {
    let alive = true;
    setStatus('loading');
    setUrl(null);
    void getThumbnailUrl(refId).then((u) => {
      if (!alive) return;
      setUrl(u);
      setStatus(u ? 'ready' : 'none');
    });
    return () => {
      alive = false;
    };
  }, [refId, version]);

  if (status === 'none') {
    return (
      <button className="preview-thumb flex h-40 flex-col items-center justify-center gap-2 text-sm text-muted" onClick={onOpen}>
        <FileText size={22} /> 無法產生縮圖，點此開啟 PDF
      </button>
    );
  }
  return (
    <button className="preview-thumb group relative block w-full overflow-hidden" onClick={onOpen} title="開啟完整閱讀分頁">
      {status === 'loading' || !url ? (
        <div className="skeleton aspect-[1/1.3] w-full rounded-none" />
      ) : (
        <img src={url} alt="PDF 第 1 頁" className="block max-h-[360px] w-full object-cover object-top" draggable={false} />
      )}
      <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-md bg-ink/80 px-2 py-1 text-xs text-white opacity-0 transition group-hover:opacity-100">
        <ArrowUpRight size={12} /> 開啟 PDF
      </span>
    </button>
  );
}

/* ----------------------------- 欄位列 ----------------------------- */

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-x-3 py-1">
      <span className="pt-0.5 text-xs leading-6 text-muted">{label}</span>
      <div className="min-w-0 text-sm leading-6">{children}</div>
    </div>
  );
}

/* ----------------------------- 未選取狀態 ----------------------------- */

function EmptyPanel({ stats }: { stats: ProgressStats }) {
  const empty = stats.total === 0;
  return (
    <div className="flex h-full flex-col justify-center px-8 py-10">
      <h2 className="text-base font-semibold text-ink">{empty ? '目前尚無文獻，請由上方新增列匯入' : '尚未選取文獻'}</h2>
      <ul className="mt-4 space-y-1.5 text-sm text-muted">
        <li>• 點一下左側文獻：快速預覽</li>
        <li>• 點兩下左側文獻：開啟完整閱讀分頁</li>
        <li>
          • 鍵盤 <kbd className="kbd">↑</kbd> / <kbd className="kbd">↓</kbd> 方向鍵：連續切換文獻
        </li>
        <li>
          • 按 <kbd className="kbd">Esc</kbd> 取消選取
        </li>
      </ul>
      <p className="mt-6 rounded-lg border border-line bg-canvas px-4 py-3 text-sm text-ink">
        📊 目前進度：共 {stats.total} 篇｜未讀 {stats.unread}｜精讀 {stats.reading}｜已引用 {stats.cited}
      </p>
    </div>
  );
}

/* ----------------------------- 主元件 ----------------------------- */

/** 側邊預覽窗格：輕量縮圖 + 原地點擊編輯（不掛載完整 PDF.js 閱讀器） */
export function PreviewPane({ r, stats, onOpen, onTagClick }: Props) {
  const lib = useLibrary();
  const toast = useToast();
  const { state, visible, track } = useSaveIndicator();

  if (!r) return <EmptyPanel stats={stats} />;

  const save = (patch: Partial<Reference>) => track(lib.updateReference(r.id, patch));
  const hasLocalPdf = lib.pdfIds.has(r.id);
  const link = linkOf(r);
  const sourceLabel = r.type === 'journal' ? '期刊' : r.type === 'website' ? '網站名稱' : r.type === 'thesis' ? '授予學校' : '出版社';
  const sourceKey: 'journal' | 'siteName' | 'publisher' = r.type === 'journal' ? 'journal' : r.type === 'website' ? 'siteName' : 'publisher';
  const open = () => onOpen(r.id);

  const copy = async (text: string) => {
    await copyText(text);
    toast(`已複製：${text}`, { kind: 'success' });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 頂部：左側存檔提示、右側開啟分頁 */}
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-4">
        <span
          className={cx('inline-flex items-center gap-1 text-xs transition-opacity duration-300', visible ? 'opacity-100' : 'opacity-0')}
          aria-live="polite"
        >
          {state === 'saving' ? (
            <>
              <Loader2 size={12} className="animate-spin text-muted" />
              <span className="text-muted">儲存中...</span>
            </>
          ) : (
            <>
              <Check size={12} className="text-success" />
              <span className="text-success">已自動儲存</span>
            </>
          )}
        </span>
        <span className="flex-1" />
        <button className="btn-secondary px-2.5 py-1 text-xs" onClick={open}>
          開啟閱讀分頁 <ArrowUpRight size={13} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-10">
        <p className="mb-1 flex items-center gap-1.5 text-xs text-muted">
          {r.type === 'website' ? <Globe size={12} /> : <FileText size={12} />}
          {TYPE_LABEL[r.type]} · {r.language === 'zh' ? '中文' : '英文'}
        </p>

        <InlineEditableText
          key={`title:${r.id}`}
          ariaLabel="標題"
          value={r.title}
          multiline
          submitOnEnter
          className="text-lg leading-snug font-semibold text-ink"
          placeholder="（未命名文獻）"
          onSave={(title) => save({ title: title.trim() || '（未命名文獻）' })}
        />

        <div className="mt-3 mb-4 flex flex-wrap items-center gap-2">
          <StatusSegment value={r.status} onChange={(status) => void save({ status })} />
          <button className="btn-ghost px-2 py-1 text-xs" onClick={() => void copy(citeParenthetical(r))} title="複製括弧引用">
            {citeParenthetical(r)}
          </button>
          <button className="btn-ghost px-2 py-1 text-xs" onClick={() => void copy(citeNarrative(r))} title="複製敘述引用">
            {citeNarrative(r)}
          </button>
        </div>

        {hasLocalPdf && (
          <div className="mb-5">
            <PdfThumbnail refId={r.id} version={lib.pdfVersions[r.id] ?? 0} onOpen={open} />
          </div>
        )}
        {!hasLocalPdf && r.cloudPdf && (
          <div className="mb-5">
            <CloudThumb r={r} onClick={open} className="w-full max-h-[360px]" />
            <p className="mt-1 text-xs text-muted">PDF 在雲端，開啟閱讀分頁即可下載到這台裝置</p>
          </div>
        )}
        {!hasLocalPdf && r.snapshotText && (
          <button className="preview-thumb mb-5 block w-full px-4 py-3 text-left" onClick={open} title="開啟網頁快照">
            <span className="mb-1 flex items-center gap-1 text-xs text-muted">
              <Globe size={12} /> 網頁純文字快照
            </span>
            <span className="line-clamp-5 font-serif text-sm leading-6 text-ink">{r.snapshotText.slice(0, 600)}</span>
          </button>
        )}

        <div className="divide-y divide-line/70">
          <Row label="作者">
            <InlineEditableText
              key={`authors:${r.id}`}
              ariaLabel="作者"
              value={authorsToText(r.authors, r.language)}
              placeholder={r.language === 'zh' ? '王小明、李大華' : 'Smith, Jane; Chen, Wei'}
              onSave={(t) => save({ authors: textToAuthors(t) })}
            />
          </Row>
          <Row label="年份">
            <InlineEditableText key={`year:${r.id}`} ariaLabel="年份" value={r.year} placeholder="—" onSave={(year) => save({ year: year.trim() })} />
          </Row>
          <Row label={sourceLabel}>
            <InlineEditableText
              key={`src:${r.id}`}
              ariaLabel={sourceLabel}
              value={r[sourceKey] ?? ''}
              className={r.type === 'journal' ? 'italic' : undefined}
              onSave={(v) => {
                const patch: Partial<Reference> = {};
                patch[sourceKey] = v.trim() || undefined;
                return save(patch);
              }}
            />
          </Row>
          <Row label="DOI">
            <div className="flex items-start gap-1">
              <div className="min-w-0 flex-1">
                <InlineEditableText
                  key={`doi:${r.id}`}
                  ariaLabel="DOI"
                  value={r.doi ?? ''}
                  className="font-mono text-[13px]"
                  placeholder="10.xxxx/xxxxx"
                  onSave={(v) => save({ doi: normalizeDoi(v) || undefined })}
                />
              </div>
              {link && (
                <a className="btn-icon h-7 w-7 shrink-0" href={link} target="_blank" rel="noreferrer" title="開啟原文" aria-label="開啟原文">
                  <ExternalLink size={14} />
                </a>
              )}
            </div>
          </Row>
          <Row label="網址">
            <UrlField r={r} onSave={(url) => save({ url })} />
          </Row>
          <Row label="標籤">
            <div className="py-0.5">
              <TagPicker tags={r.tags} onChange={(tags) => void save({ tags })} onTagClick={onTagClick} />
            </div>
          </Row>
        </div>

        <div className="mt-5">
          <AbstractSection r={r} onSave={(abstract) => save({ abstract })} />
        </div>

        <section className="mt-5">
          <h3 className="section-title mb-1">快速筆記</h3>
          <InlineEditableText
            key={`notes:${r.id}`}
            ariaLabel="快速筆記"
            value={r.notes}
            multiline
            placeholder="點此寫下想法…"
            className="min-h-12 text-sm leading-6 text-ink"
            onSave={(notes) => save({ notes })}
          />
        </section>

        <div className="mt-5">
          <Attachments r={r} />
        </div>

        {r.quotes.length > 0 && (
          <section className="mt-5">
            <h3 className="section-title mb-2">
              <Quote size={12} /> 引用句 {r.quotes.length}
            </h3>
            <ul className="space-y-2">
              {r.quotes.slice(0, 3).map((q) => (
                <li key={q.id} className="border-l-2 border-line pl-3 text-sm leading-6 text-ink">
                  <span className="line-clamp-3">{q.text}</span>
                  {q.page ? <span className="text-xs text-muted"> p.{q.page}</span> : null}
                </li>
              ))}
            </ul>
            {r.quotes.length > 3 && (
              <button className="mt-2 text-xs text-accent hover:underline" onClick={open}>
                在閱讀分頁查看全部 {r.quotes.length} 則
              </button>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
