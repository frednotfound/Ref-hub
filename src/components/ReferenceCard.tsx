import { memo } from 'react';
import { BookMarked, ExternalLink, FileText, Globe, GraduationCap, Newspaper, Quote, Trash2 } from 'lucide-react';
import { citeNarrative, citeParenthetical } from '../lib/apa';
import { copyText } from '../lib/clipboard';
import { linkOf } from '../lib/exporters';
import { authorsLine, cx } from '../lib/util';
import { useToast } from '../store/toast';
import type { ReadStatus, RefType, Reference } from '../types';
import { Hl, STATUS_ORDER, StatusPill } from './ui';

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
  hasLocalPdf: boolean;
  projectNames?: string[];
  onToggleSelect?: () => void;
  onOpen: () => void;
  onStatus: (s: ReadStatus) => void;
  onDelete?: () => void;
}

function ReferenceCardBase({ r, terms, snippet, selected, hasLocalPdf, projectNames, onToggleSelect, onOpen, onStatus, onDelete }: Props) {
  const toast = useToast();
  const Icon = TYPE_ICON[r.type];
  const link = linkOf(r);
  const meta = [r.year, r.journal || r.siteName || r.publisher].filter(Boolean).join(' · ');
  const nextStatus = STATUS_ORDER[(STATUS_ORDER.indexOf(r.status) + 1) % STATUS_ORDER.length];

  const copy = async (text: string) => {
    await copyText(text);
    toast(`已複製：${text}`, { kind: 'success' });
  };

  return (
    <article
      className={cx(
        'group card flex gap-3 p-4 transition hover:border-brand-200',
        selected && 'border-brand-500 bg-brand-50/40 ring-1 ring-brand-500',
      )}
    >
      {onToggleSelect && (
        <input
          type="checkbox"
          aria-label="選取"
          className="mt-1 h-4 w-4 shrink-0 accent-brand-600"
          checked={Boolean(selected)}
          onChange={onToggleSelect}
        />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <Icon size={15} className="mt-0.5 shrink-0 text-stone-400" aria-label={TYPE_LABEL[r.type]} />
          <button className="min-w-0 flex-1 text-left font-medium leading-snug hover:text-brand-700" onClick={onOpen}>
            <Hl text={r.title} terms={terms} />
          </button>
          <StatusPill status={r.status} onClick={() => onStatus(nextStatus)} />
        </div>
        <p className="mt-1 truncate pl-6 text-sm text-stone-600">
          <Hl text={authorsLine(r.authors, r.language) || '（無作者）'} terms={terms} />
          {meta && <span className="text-muted"> · {meta}</span>}
        </p>
        {snippet && (
          <p className="mt-1.5 line-clamp-2 pl-6 text-xs text-stone-500">
            <span className="mr-1 rounded bg-stone-100 px-1 text-[10px] text-stone-500">{snippet.source}</span>
            <Hl text={snippet.text} terms={terms} />
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-6">
          {r.hasPdf && (
            <span className={cx('tag', !hasLocalPdf && 'opacity-60')} title={hasLocalPdf ? '本機有 PDF' : 'PDF 存在另一台裝置'}>
              <FileText size={11} /> PDF{!hasLocalPdf && '（其他裝置）'}
            </span>
          )}
          {r.quotes.length > 0 && (
            <span className="tag">
              <Quote size={11} /> {r.quotes.length}
            </span>
          )}
          {r.tags.map((t) => (
            <span key={t} className="tag">
              #<Hl text={t} terms={terms} />
            </span>
          ))}
          {projectNames && projectNames.length > 0 && (
            <span className="truncate text-[11px] text-stone-400">{projectNames.join('、')}</span>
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
              <button className="btn-icon hover:text-red-600" title="移到垃圾桶" aria-label="移到垃圾桶" onClick={onDelete}>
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
