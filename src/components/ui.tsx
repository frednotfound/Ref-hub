import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, FolderInput, X } from 'lucide-react';
import { highlightRanges } from '../lib/search';
import { cx } from '../lib/util';
import type { Project, ReadStatus } from '../types';

/* ------------------------------- Modal ------------------------------- */

/** 目前開著的對話框（後開的在最後） */
const modalStack: number[] = [];
let modalSeq = 0;

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    // 對話框疊在另一個對話框上時（例如設定裡跳出確認框），Esc 只關最上面那一個
    const id = ++modalSeq;
    modalStack.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && modalStack[modalStack.length - 1] === id) {
        e.stopPropagation();
        closeRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      modalStack.splice(modalStack.indexOf(id), 1);
    };
  }, [open]);

  if (!open) return null;
  const width = { sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-3xl', xl: 'max-w-5xl' }[size];
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="backdrop" onClick={onClose} />
      <div className={cx('relative z-50 flex max-h-[92dvh] w-full animate-slide-in flex-col rounded-t-xl bg-surface shadow-2xl sm:rounded-xl', width)}>
        <header className="flex items-center gap-3 border-b border-line px-5 py-3.5">
          <h2 id={titleId} className="flex-1 text-base font-semibold">
            {title}
          </h2>
          <button className="btn-icon" aria-label="關閉" onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          // 手機上對話框貼齊底部，留出 Home 指示條的空間
          <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 pt-3 pb-[max(env(safe-area-inset-bottom),12px)]">{footer}</footer>
        )}
      </div>
    </div>
  );
}

/* ------------------------------- 骨架屏 ------------------------------- */

export function SkeletonCard({ label }: { label?: string }) {
  return (
    <div className="card p-4" aria-busy="true">
      <div className="skeleton mb-3 h-4 w-3/4" />
      <div className="skeleton mb-2 h-3 w-1/2" />
      <div className="skeleton h-3 w-1/3" />
      {label && <p className="mt-3 truncate text-xs text-muted">{label}</p>}
    </div>
  );
}

/* ------------------------------- 高亮 ------------------------------- */

export function Hl({ text, terms, className }: { text: string; terms: string[]; className?: string }) {
  const parts = useMemo(() => {
    const ranges = highlightRanges(text, terms);
    if (!ranges.length) return [text];
    const out: ReactNode[] = [];
    let last = 0;
    ranges.forEach(([s, e], i) => {
      if (s > last) out.push(text.slice(last, s));
      out.push(
        <mark key={i} className="mark">
          {text.slice(s, e)}
        </mark>,
      );
      last = e;
    });
    if (last < text.length) out.push(text.slice(last));
    return out;
  }, [text, terms]);
  return <span className={className}>{parts}</span>;
}

/* ------------------------------- 狀態 ------------------------------- */

export const STATUS_LABEL: Record<ReadStatus, string> = { unread: '未讀', reading: '閱讀中', cited: '已引用' };
export const STATUS_ORDER: ReadStatus[] = ['unread', 'reading', 'cited'];

export function StatusPill({ status, onClick }: { status: ReadStatus; onClick?: () => void }) {
  const cls = cx('inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium', `status-${status}`, onClick && 'hover:ring-2 hover:ring-brand-100');
  if (!onClick) return <span className={cls}>{STATUS_LABEL[status]}</span>;
  return (
    <button className={cls} title="點擊切換狀態" onClick={onClick}>
      {STATUS_LABEL[status]}
    </button>
  );
}

export function StatusSegment({ value, onChange }: { value: ReadStatus; onChange: (s: ReadStatus) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-line bg-stone-50 p-0.5">
      {STATUS_ORDER.map((s) => (
        <button
          key={s}
          className={cx('rounded-md px-2.5 py-1 text-xs font-medium transition', value === s ? `status-${s} shadow-sm` : 'text-stone-500 hover:text-ink')}
          onClick={() => onChange(s)}
        >
          {STATUS_LABEL[s]}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------- 專案選單 ------------------------------- */

export function ProjectMenu({
  label,
  icon,
  projects,
  exclude,
  onPick,
  onCreate,
}: {
  label: string;
  icon?: ReactNode;
  projects: Project[];
  exclude?: string | null;
  onPick: (id: string) => void;
  onCreate?: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  const list = projects.filter((p) => p.id !== exclude);
  return (
    <div className="relative" ref={ref}>
      <button className="btn-secondary" onClick={() => setOpen((o) => !o)}>
        {icon ?? <FolderInput size={15} />}
        {label}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="absolute left-0 z-30 mt-1 w-64 animate-slide-in rounded-xl border border-line bg-surface p-1 shadow-xl">
          <div className="max-h-64 overflow-y-auto">
            {list.length === 0 && <p className="px-3 py-2 text-xs text-muted">沒有其他專案</p>}
            {list.map((p) => (
              <button
                key={p.id}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-stone-100"
                onClick={() => {
                  onPick(p.id);
                  setOpen(false);
                }}
              >
                <span className="flex-1 truncate">{p.name}</span>
              </button>
            ))}
          </div>
          {onCreate && (
            <form
              className="mt-1 flex gap-1 border-t border-line p-1 pt-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!name.trim()) return;
                onCreate(name.trim());
                setName('');
                setOpen(false);
              }}
            >
              <input className="input py-1.5" placeholder="＋ 新專案名稱" value={name} onChange={(e) => setName(e.target.value)} />
              <button className="btn-icon shrink-0" aria-label="建立">
                <Check size={16} />
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------- 其他 ------------------------------- */

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">{icon}</div>
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 max-w-sm text-sm text-muted">{children}</div>}
    </div>
  );
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="label">{label}</span>
      {children}
    </label>
  );
}
