import { ArrowLeft, FileText, Globe, X } from 'lucide-react';
import { cx } from '../lib/util';
import type { ReaderTab, Reference } from '../types';

interface Props {
  tabs: ReaderTab[];
  active: string | null;
  refs: Map<string, Reference>;
  backLabel: string;
  onBack: () => void;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
}

/** 動態分頁列：只有開啟文獻時才滑出 */
export function TabBar({ tabs, active, refs, backLabel, onBack, onActivate, onClose }: Props) {
  if (!tabs.length) return null;
  return (
    <nav className="flex animate-slide-in items-stretch gap-1 overflow-x-auto border-b border-line bg-stone-100/80 px-2 pt-1.5" aria-label="文獻分頁">
      <button
        className={cx(
          'flex shrink-0 items-center gap-1.5 rounded-t-lg px-3 py-1.5 text-sm transition',
          active === null ? 'bg-surface font-medium text-ink shadow-sm' : 'text-stone-500 hover:bg-white/60 hover:text-ink',
        )}
        onClick={onBack}
      >
        <ArrowLeft size={14} /> {backLabel}
      </button>
      <span className="my-2 w-px shrink-0 bg-line" />
      {tabs.map((t) => {
        const r = refs.get(t.refId);
        const isActive = active === t.refId;
        const Icon = r?.type === 'website' ? Globe : FileText;
        return (
          <div
            key={t.refId}
            className={cx(
              'group flex max-w-56 shrink-0 items-center gap-1 rounded-t-lg pr-1 pl-3 text-sm transition',
              isActive ? 'bg-surface text-ink shadow-sm' : 'text-stone-500 hover:bg-white/60',
            )}
          >
            <button className="flex min-w-0 items-center gap-1.5 py-1.5" onClick={() => onActivate(t.refId)} title={r?.title}>
              <Icon size={13} className="shrink-0" />
              <span className="truncate">{r?.title ?? '（已刪除）'}</span>
            </button>
            <button
              className="rounded p-0.5 opacity-60 hover:bg-stone-200 hover:opacity-100"
              aria-label="關閉分頁"
              title="關閉（Esc）"
              onClick={() => onClose(t.refId)}
            >
              <X size={13} />
            </button>
          </div>
        );
      })}
    </nav>
  );
}
