import { lazy, Suspense, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { CloudDownload, Download, ExternalLink, FileText, FileUp, Globe, Loader2, NotebookPen, RefreshCw, Scissors, Trash2 } from 'lucide-react';
import { openInPdfEditor } from '../lib/bridge';
import { linkOf } from '../lib/exporters';
import { settings } from '../lib/settings';
import { clamp, cx, downloadBlob, formatBytes, nowIso, safeFilename, uid } from '../lib/util';
import { isPdfFile } from '../store/adder';
import { useLibrary } from '../store/library';
import { useCloudPdf } from '../store/cloudPdf';
import { useToast } from '../store/toast';
import type { ReaderTab, Reference } from '../types';
import { QuoteButton, useSelectionPopup, type SelectionInfo } from './selection';
import { SidePanel } from './SidePanel';
import { CloudThumb } from './CloudThumb';
import { askConfirm } from './ConfirmDialog';

const PdfViewer = lazy(() => import('./PdfViewer'));

function SnapshotViewer({ r, onQuote }: { r: Reference; onQuote: (s: SelectionInfo) => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const { sel, clear } = useSelectionPopup(ref);
  return (
    <div className="flex h-full min-h-0 flex-col bg-stone-100">
      <div className="flex items-center gap-2 border-b border-line bg-surface px-3 py-1.5 text-xs text-muted">
        <Globe size={13} /> 網頁純文字快照{r.accessDate && ` · 擷取於 ${r.accessDate}`}
      </div>
      <div ref={ref} className="relative min-h-0 flex-1 overflow-y-auto px-4 py-6">
        <article className="mx-auto max-w-2xl rounded-xl bg-surface px-8 py-8 font-serif text-base leading-8 whitespace-pre-wrap shadow-sm">
          {r.snapshotText}
        </article>
        {sel && (
          <QuoteButton
            sel={sel}
            onSave={(s) => {
              onQuote(s);
              clear();
            }}
          />
        )}
      </div>
    </div>
  );
}

function NoDocument({ r, onAttach }: { r: Reference; onAttach: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const cloud = useCloudPdf();
  const link = linkOf(r);
  const busy = cloud.downloading.has(r.id);

  if (r.cloudPdf) {
    const load = () => void cloud.downloadPdf(r);
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-stone-100 p-8 text-center">
        <CloudThumb r={r} onClick={busy ? undefined : load} />
        <p className="font-medium">PDF 在雲端</p>
        <p className="max-w-sm text-sm text-muted">點一下即可下載到這台裝置（{formatBytes(r.cloudPdf.size)}），之後開啟就不用再下載。</p>
        <button className="btn-primary" disabled={busy} onClick={load}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : <CloudDownload size={15} />}
          {busy ? '下載中…' : '從雲端載入 PDF'}
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 bg-stone-100 p-8 text-center">
      <FileText size={32} className="text-stone-300" />
      <p className="font-medium">{r.hasPdf ? 'PDF 存放在另一台裝置' : '這篇文獻還沒有 PDF'}</p>
      <p className="max-w-sm text-sm text-muted">
        {r.hasPdf
          ? '那台裝置還沒把 PDF 上傳雲端（可在「儲存空間管理」開啟「PDF 上傳雲端」）。你也可以在這台裝置重新附加檔案。'
          : '附加 PDF 後即可在此閱讀、反白存成引用句，並進行全文搜尋。'}
      </p>
      <div className="flex gap-2">
        <button className="btn-primary" onClick={() => input.current?.click()}>
          <FileUp size={15} /> 附加 PDF
        </button>
        {link && (
          <a className="btn-secondary" href={link} target="_blank" rel="noreferrer">
            <ExternalLink size={15} /> 開啟原文
          </a>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) onAttach(f);
        }}
      />
    </div>
  );
}

interface Props {
  tab: ReaderTab;
  isMobile: boolean;
  onTabState: (patch: Partial<ReaderTab>) => void;
  /** 點標籤時搜尋該標籤 */
  onSearch?: (q: string) => void;
}

/** 左右分欄閱讀器：左 PDF／快照，右引用句、筆記與矩陣 */
export default function ReaderView({ tab, isMobile, onTabState, onSearch }: Props) {
  const lib = useLibrary();
  const toast = useToast();
  const r = lib.references.find((x) => x.id === tab.refId);
  const hasLocal = r ? lib.pdfIds.has(r.id) : false;
  const version = r ? lib.pdfVersions[r.id] ?? 0 : 0;

  const [blob, setBlob] = useState<Blob | null>(null);
  const [localStamp, setLocalStamp] = useState<string | null>(null);
  const cloud = useCloudPdf();
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [ratio, setRatio] = useState(() => settings.getSplit());
  const [jump, setJump] = useState<{ page: number; nonce: number }>();
  const [mobilePane, setMobilePane] = useState<'doc' | 'notes'>('doc');
  const pos = useRef({ scrollTop: tab.scrollTop, page: tab.page });
  const splitRef = useRef<HTMLDivElement>(null);
  const onTabStateRef = useRef(onTabState);
  onTabStateRef.current = onTabState;

  // 卸載（切換分頁）時才回寫捲動位置，避免捲動時整個 App 重新渲染
  useEffect(() => () => onTabStateRef.current(pos.current), []);

  useEffect(() => {
    let alive = true;
    if (!r || !hasLocal) {
      setBlob(null);
      return;
    }
    setLoadingPdf(true);
    lib
      .getPdf(r.id)
      .then((rec) => {
        if (!alive) return;
        setBlob(rec?.blob ?? null);
        setLocalStamp(rec?.updatedAt ?? null);
      })
      .catch(() => alive && setBlob(null))
      .finally(() => {
        if (alive) setLoadingPdf(false);
      });
    return () => {
      alive = false;
    };
  }, [r?.id, hasLocal, version]);

  if (!r) return <div className="p-8 text-center text-muted">這篇文獻已不存在</div>;

  const saveQuote = (s: SelectionInfo) => {
    lib.updateReferences([r.id], (cur) => ({
      quotes: [...cur.quotes, { id: uid(), text: s.text, page: s.page, createdAt: nowIso() }],
      status: cur.status === 'unread' ? 'reading' : cur.status,
    }));
    toast('已存為引用句', { kind: 'success' });
  };

  const attach = (f: File) => {
    if (!isPdfFile(f)) {
      toast('只支援 PDF 檔案', { kind: 'error' });
      return;
    }
    void lib.attachPdf(r.id, f, f.name).then(
      () => toast('已附加 PDF', { kind: 'success' }),
      (err) => toast(`附加 PDF 失敗：${err instanceof Error ? err.message : String(err)}`, { kind: 'error' }),
    );
  };

  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const host = splitRef.current;
    if (!host) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = host.getBoundingClientRect();
    let latest = ratio;
    let frame = 0;
    // 每個畫格最多更新一次欄寬，避免每次滑鼠移動都重畫整個閱讀器
    const move = (ev: PointerEvent) => {
      latest = clamp((ev.clientX - rect.left) / rect.width, 0.25, 0.8);
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          setRatio(latest);
        });
      }
    };
    const up = () => {
      cancelAnimationFrame(frame);
      setRatio(latest);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      settings.setSplit(latest);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const docPane = (
    <div className="flex h-full min-h-0 flex-col">
      {hasLocal && (
        <div className="flex items-center gap-1 border-b border-line bg-surface px-2 py-1">
          <span className="truncate px-1 text-xs text-muted">PDF</span>
          <span className="flex-1" />
          <button
            className="btn-ghost px-2 py-1 text-xs"
            title="在 PDF-editor 中裁切、壓縮或編輯；存檔後會自動回傳更新"
            onClick={() => openInPdfEditor(r.id, `${safeFilename(r.title)}.pdf`, lib.getPdf(r.id).then((x) => x?.blob), (m, kind) => toast(m, { kind }))}
          >
            <Scissors size={13} /> 裁切／編輯 PDF
          </button>
          <button className="btn-icon h-7 w-7" title="下載 PDF" disabled={!blob} onClick={() => blob && downloadBlob(blob, `${safeFilename(r.title)}.pdf`)}>
            <Download size={14} />
          </button>
          <button
            className="btn-icon h-7 w-7 hover:text-red-600"
            title="移除這台裝置上的 PDF"
            onClick={async () => {
              const ok = await askConfirm(
                r.cloudPdf
                  ? { title: '移除這台裝置上的 PDF？', message: '雲端副本會保留，之後可再下載。', confirmLabel: '移除 PDF', danger: true }
                  : { title: '移除此文獻的 PDF？', message: '（書目、引用句與筆記都會保留）', confirmLabel: '移除 PDF', danger: true },
              );
              if (!ok) return;
              void lib.removePdf(r.id).catch((err) => toast(`移除 PDF 失敗：${err instanceof Error ? err.message : String(err)}`, { kind: 'error' }));
            }}
          >
            <Trash2 size={14} />
          </button>
        </div>
      )}
      {hasLocal && r.cloudPdf && localStamp && r.cloudPdf.updatedAt > localStamp && (
        <div className="flex items-center gap-2 border-b border-brand-200 bg-brand-50 px-3 py-1.5 text-xs text-brand-700">
          <RefreshCw size={13} />
          <span className="flex-1">雲端有較新版本的 PDF（可能在其他裝置編輯過）</span>
          <button className="font-medium underline" disabled={cloud.downloading.has(r.id)} onClick={() => void cloud.downloadPdf(r)}>
            {cloud.downloading.has(r.id) ? '更新中…' : '更新'}
          </button>
        </div>
      )}
      <div className="min-h-0 flex-1">
        {hasLocal ? (
          blob ? (
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center text-muted">
                  <Loader2 size={22} className="animate-spin" />
                </div>
              }
            >
              <PdfViewer
                key={`${r.id}:${version}`}
                blob={blob}
                initialScroll={tab.scrollTop}
                jump={jump}
                onPosition={(scrollTop, page) => {
                  pos.current = { scrollTop, page };
                }}
                onQuote={saveQuote}
              />
            </Suspense>
          ) : (
            <div className="flex h-full items-center justify-center text-muted">
              {loadingPdf ? <Loader2 size={22} className="animate-spin" /> : '無法讀取 PDF'}
            </div>
          )
        ) : r.snapshotText ? (
          <SnapshotViewer r={r} onQuote={saveQuote} />
        ) : (
          <NoDocument r={r} onAttach={attach} />
        )}
      </div>
    </div>
  );

  const notesPane = (
    <SidePanel
      r={r}
      projectId={tab.projectId}
      onTagClick={onSearch ? (t) => onSearch(`#${t}`) : undefined}
      onJump={(page) => {
        setJump({ page, nonce: Date.now() });
        if (isMobile) setMobilePane('doc');
      }}
    />
  );

  if (isMobile) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="grid grid-cols-2 border-b border-line bg-surface p-1">
          {(['doc', 'notes'] as const).map((k) => (
            <button
              key={k}
              className={cx('btn rounded-md py-2', mobilePane === k ? 'bg-brand-50 text-brand-700' : 'text-stone-500')}
              onClick={() => setMobilePane(k)}
            >
              {k === 'doc' ? (
                <>
                  <FileText size={15} /> PDF／原文
                </>
              ) : (
                <>
                  <NotebookPen size={15} /> 筆記
                </>
              )}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1">{mobilePane === 'doc' ? docPane : notesPane}</div>
      </div>
    );
  }

  return (
    <div ref={splitRef} className="flex h-full min-h-0">
      <div className="min-w-0" style={{ width: `${ratio * 100}%` }}>
        {docPane}
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="調整欄寬"
        className="group relative w-1.5 shrink-0 cursor-col-resize bg-line transition hover:bg-brand-200"
        onPointerDown={startDrag}
        onDoubleClick={() => {
          setRatio(0.6);
          settings.setSplit(0.6);
        }}
      >
        <span className="absolute top-1/2 left-1/2 h-8 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-stone-400 opacity-0 group-hover:opacity-100" />
      </div>
      <div className="min-w-0 flex-1 border-l border-line">{notesPane}</div>
    </div>
  );
}
