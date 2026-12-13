import { memo, type MouseEvent } from 'react';
import { BookMarked, ExternalLink, FileText, Globe, GraduationCap, Languages, Newspaper, Quote, Trash2 } from 'lucide-react';
import { citeNarrative, citeParenthetical } from '../lib/apa';
import { copyText } from '../lib/clipboard';
import { linkOf } from '../lib/exporters';
import { authorsLine, cx } from '../lib/util';
import { useToast } from '../store/toast';
import type { ReadStatus, RefType, Reference } from '../types';
import { Hl, STATUS_ORDER, StatusPill } from './ui';
import { TagChip } from './TagPicker';

export const TYPE_ICON: Record<RefType, typeof Newspaper> = {
  journal: Newspaper,
  website: Globe,
  thesis: GraduationCap,
  book: BookMarked,
};

export const TYPE_LABEL: Record<RefType, string> = { journal: '期刊', website: '網頁', thesis: '學位論文', book: '書籍' };

interface Props {
  r: Reference;
  terms: string[];
  snippet?: { source: string; text: string };
  selected?: boolean;
  /** 側邊預覽模式中目前預覽的文獻 */
  active?: boolean;
  hasLocalPdf: boolean;
  projectNames?: string[];
  // 回呼都收文獻本身，呼叫端才能傳同一個函式給每張卡片，memo 才不會失效
  onToggleSelect?: (r: Reference) => void;
  /** 提供時：點一下 = 預覽、點兩下 = 開啟分頁；未提供時點一下就開啟分頁 */
  onPreview?: (r: Reference) => void;
  onOpen: (r: Reference) => void;
  onStatus: (r: Reference, s: ReadStatus) => void;
  onDelete?: (r: Reference) => void;
  /** 點標籤時（搜尋該標籤） */
  onTagClick?: (tag: string) => void;
}

/** 點到卡片內的按鈕、連結、勾選框時不觸發卡片本身的點擊 */
const isInteractive = (target: EventTarget | null) =>
  target instanceof Element && Boolean(target.closest('button, a, input, textarea, select, label'));

function ReferenceCardBase({ r, terms, snippet, selected, active, hasLocalPdf, projectNames, onToggleSelect, onPreview, onOpen, onStatus, onDelete, onTagClick }: Props) {
  const termSet = terms.map((t) => t.replace(/^[#＃]/, '').toLowerCase()).filter(Boolean);
  const toast = useToast();
  const Icon = TYPE_ICON[r.type];
  const link = linkOf(r);
  const meta = [r.year, r.journal || r.siteName || r.publisher].filter(Boolean).join(' · ');
  const nextStatus = STATUS_ORDER[(STATUS_ORDER.indexOf(r.status) + 1) % STATUS_ORDER.length];

  const copy = async (text: string) => {
    await copyText(text);
    toast(`已複製：${text}`, { kind: 'success' });
  };

  const onClick = (e: MouseEvent) => {
    if (isInteractive(e.target)) return;
    (onPreview ?? onOpen)(r);
  };
  const onDoubleClick = (e: MouseEvent) => {
    if (!onPreview || isInteractive(e.target)) return;
    window.getSelection()?.removeAllRanges();
    onOpen(r);
  };

  return (
    <article
      data-ref-id={r.id}
      tabIndex={0}
      aria-current={active ? 'true' : undefined}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !isInteractive(e.target)) onOpen(r);
      }}
      className={cx(
        'ref-card group flex cursor-pointer gap-3 p-4',
        onPreview && 'select-none',
        selected && 'ref-card-selected',
        active && 'ref-card-active',
      )}
    >
      {onToggleSelect && (
        <input
          type="checkbox"
          aria-label="選取"
          className="mt-1 h-4 w-4 shrink-0 accent-brand-600"
          checked={Boolean(selected)}
          onChange={() => onToggleSelect(r)}
        />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <Icon size={15} className="mt-0.5 shrink-0 text-faint" aria-label={TYPE_LABEL[r.type]} />
          <h3 className="min-w-0 flex-1 font-medium leading-snug text-ink">
            <Hl text={r.title} terms={terms} />
          </h3>
          <StatusPill status={r.status} onClick={() => onStatus(r, nextStatus)} />
        </div>
        <p className="mt-1 truncate pl-6 text-sm text-stone-600">
          <Hl text={authorsLine(r.authors, r.language) || '（無作者）'} terms={terms} />
          {meta && <span className="text-muted"> · {meta}</span>}
        </p>
        {snippet && (
          <p className="mt-1.5 line-clamp-2 pl-6 text-xs text-stone-500">
            <span className="mr-1 rounded bg-stone-100 px-1 text-stone-600">{snippet.source}</span>
            <Hl text={snippet.text} terms={terms} />
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-6">
          {r.hasPdf && (
            <span className={cx('tag', !hasLocalPdf && 'opacity-60')} title={hasLocalPdf ? '本機有 PDF' : r.cloudPdf ? 'PDF 在雲端，開啟時下載' : 'PDF 存在另一台裝置'}>
              <FileText size={11} /> PDF{!hasLocalPdf && (r.cloudPdf ? '（雲端）' : '（其他裝置）')}
            </span>
          )}
          {r.digest && (
            <span className="tag" title="附有 paper-digest 中文摘要（閱讀器中可切換原文／摘要）">
              <Languages size={11} /> 摘要
            </span>
          )}
          {r.quotes.length > 0 && (
            <span className="tag">
              <Quote size={11} /> {r.quotes.length}
            </span>
          )}
          {r.tags.map((t) => (
            <TagChip
              key={t}
              name={t}
              size="xs"
              highlighted={termSet.some((q) => t.toLowerCase().includes(q))}
              onClick={onTagClick ? () => onTagClick(t) : undefined}
            />
          ))}
          {projectNames && projectNames.length > 0 && (
            <span className="truncate text-xs text-muted">{projectNames.join('、')}</span>
          )}
          <span className="ml-auto flex items-center gap-0.5 opacity-100 transition sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
            <button className="btn-ghost px-2 py-1 text-xs" title="複製括弧引用" onClick={() => void copy(citeParenthetical(r))}>
              {r.language === 'zh' ? '（作者，年）' : '(作者, 年)'}
            </button>
            <button className="btn-ghost px-2 py-1 text-xs" title="複製敘述引用" onClick={() => void copy(citeNarrative(r))}>
              {r.language === 'zh' ? '作者（年）' : '作者 (年)'}
            </button>
            {link && (
              <a className="btn-icon" href={link} target="_blank" rel="noreferrer" title="開啟原文" aria-label="開啟原文">
                <ExternalLink size={15} />
              </a>
            )}
            {onDelete && (
              <button className="btn-icon hover:text-red-600" title="移到垃圾桶" aria-label="移到垃圾桶" onClick={() => onDelete(r)}>
                <Trash2 size={15} />
              </button>
            )}
          </span>
        </div>
      </div>
    </article>
  );
}

export const ReferenceCard = memo(ReferenceCardBase);
