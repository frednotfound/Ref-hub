import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { cleanTag, colorStyle, TAG_COLORS } from '../lib/tags';
import { cx } from '../lib/util';
import { useLibrary } from '../store/library';
import type { TagColor } from '../types';

/* ------------------------------ 單一標籤 ------------------------------ */

export function TagChip({
  name,
  highlighted,
  onClick,
  onRemove,
  size = 'sm',
}: {
  name: string;
  highlighted?: boolean;
  onClick?: () => void;
  onRemove?: () => void;
  size?: 'xs' | 'sm';
}) {
  const { tagColorOf } = useLibrary();
  const style = colorStyle(tagColorOf(name));
  const cls = cx(
    'inline-flex max-w-full items-center gap-1 rounded-full ring-1 ring-inset',
    size === 'xs' ? 'px-1.5 py-px text-xs' : 'px-2 py-0.5 text-xs',
    style.chip,
    highlighted && 'ring-2 ring-accent',
  );
  const label = <span className="truncate">{name}</span>;
  return (
    <span className={cls}>
      {onClick ? (
        <button className="min-w-0 truncate hover:underline" title={`搜尋標籤「${name}」`} onClick={onClick}>
          {label}
        </button>
      ) : (
        label
      )}
      {/* 移除鈕：圖示維持小小的，但用看不見的外框把可點範圍放大，比較好按 */}
      {onRemove && (
        <button
          className="relative -mr-0.5 flex h-4 w-4 items-center justify-center rounded-full opacity-60 after:absolute after:-inset-1.5 after:content-[''] hover:opacity-100 hover:bg-black/5"
          aria-label={`移除標籤 ${name}`}
          onClick={onRemove}
        >
          <X size={11} />
        </button>
      )}
    </span>
  );
}

/* ------------------------------ 顏色選擇列 ------------------------------ */

function Swatches({ value, onPick }: { value: TagColor; onPick: (c: TagColor) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="標籤顏色">
      {TAG_COLORS.map((c) => (
        <button
          key={c.key}
          role="radio"
          aria-checked={value === c.key}
          title={c.label}
          className={cx('flex h-5 w-5 items-center justify-center rounded-full', c.dot, value === c.key && 'ring-2 ring-accent ring-offset-1')}
          onClick={() => onPick(c.key)}
        >
          {value === c.key && <Check size={11} className="text-white" />}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------ 標籤選擇器 ------------------------------ */

interface Props {
  tags: string[];
  onChange: (tags: string[]) => void;
  readOnly?: boolean;
  /** 點標籤時（例如搜尋這個標籤） */
  onTagClick?: (tag: string) => void;
}

/** 顯示文獻的彩色標籤；可新增、移除、從既有標籤快速挑選並改顏色 */
export function TagPicker({ tags, onChange, readOnly, onTagClick }: Props) {
  const { allTags, tagColorOf, setTagColor } = useLibrary();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [newColor, setNewColor] = useState<TagColor | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  useEffect(() => {
    if (!open) {
      setQ('');
      setEditing(null);
      setNewColor(null);
    }
  }, [open]);

  const typed = cleanTag(q);
  const matches = useMemo(() => {
    const k = typed.toLowerCase();
    return allTags.filter((t) => !k || t.name.toLowerCase().includes(k)).slice(0, 12);
  }, [allTags, typed]);
  const exists = allTags.some((t) => t.name.toLowerCase() === typed.toLowerCase()) || tags.some((t) => t.toLowerCase() === typed.toLowerCase());

  const toggle = (name: string) => onChange(tags.includes(name) ? tags.filter((t) => t !== name) : [...tags, name]);

  const create = () => {
    if (!typed) return;
    if (exists) {
      const found = allTags.find((t) => t.name.toLowerCase() === typed.toLowerCase())?.name ?? typed;
      if (!tags.includes(found)) onChange([...tags, found]);
    } else {
      setTagColor(typed, newColor ?? tagColorOf(typed));
      onChange([...tags, typed]);
    }
    setQ('');
    setNewColor(null);
  };

  return (
    <div className="relative flex flex-wrap items-center gap-1" ref={boxRef}>
      {tags.map((t) => (
        <TagChip key={t} name={t} onClick={onTagClick ? () => onTagClick(t) : undefined} onRemove={readOnly ? undefined : () => toggle(t)} />
      ))}
      {!readOnly && (
        <button
          className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-stone-300 px-2 py-0.5 text-xs text-muted hover:border-accent hover:text-accent"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
        >
          <Plus size={11} /> 標籤
        </button>
      )}
      {readOnly && !tags.length && <span className="text-xs text-faint">（無標籤）</span>}

      {open && (
        <div
          className="absolute top-full left-0 z-40 mt-1 w-72 animate-slide-in rounded-lg border border-line bg-surface p-2 shadow-lg"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setOpen(false);
            }
          }}
        >
          <input
            autoFocus
            className="input py-1.5"
            placeholder="搜尋或新增標籤，按 Enter"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                create();
              }
            }}
          />

          {typed && !exists && (
            <div className="mt-2 rounded-md bg-stone-50 p-2">
              <div className="mb-2 flex items-center gap-2 text-xs text-muted">
                建立
                <span className={cx('rounded-full px-2 py-0.5 ring-1 ring-inset', colorStyle(newColor ?? tagColorOf(typed)).chip)}>{typed}</span>
              </div>
              <Swatches value={newColor ?? tagColorOf(typed)} onPick={setNewColor} />
              <button className="btn-primary mt-2 w-full py-1 text-xs" onClick={create}>
                建立並加入
              </button>
            </div>
          )}

          <ul className="mt-2 max-h-60 overflow-y-auto">
            {matches.map((t) => {
              const on = tags.includes(t.name);
              const style = colorStyle(tagColorOf(t.name));
              return (
                <li key={t.name}>
                  <div className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-stone-50">
                    <button
                      className={cx('h-3.5 w-3.5 shrink-0 rounded-full', style.dot)}
                      title="更改顏色"
                      aria-label={`更改「${t.name}」的顏色`}
                      onClick={() => setEditing(editing === t.name ? null : t.name)}
                    />
                    <button className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm" onClick={() => toggle(t.name)}>
                      <span className="truncate">{t.name}</span>
                      <span className="text-xs text-muted tabular-nums">{t.count}</span>
                      {on && <Check size={14} className="ml-auto text-accent" />}
                    </button>
                  </div>
                  {editing === t.name && (
                    <div className="px-1.5 pt-1 pb-2 pl-7">
                      <Swatches
                        value={tagColorOf(t.name)}
                        onPick={(c) => {
                          setTagColor(t.name, c);
                          setEditing(null);
                        }}
                      />
                    </div>
                  )}
                </li>
              );
            })}
            {!matches.length && !typed && <li className="px-2 py-1.5 text-xs text-muted">還沒有任何標籤，輸入名稱建立第一個</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
