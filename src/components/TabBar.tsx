import { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, FileText, FolderOpen, Globe, Home, Library, Trash2, X } from 'lucide-react';
import { cx } from '../lib/util';
import type { ReaderTab, Reference } from '../types';

export type ListTabIcon = 'home' | 'folder' | 'library' | 'trash';

const LIST_ICON = { home: Home, folder: FolderOpen, library: Library, trash: Trash2 } as const;

/* ------------------------------ 上一步／下一步 ------------------------------ */

export function NavArrows({ canBack, canForward, onBack, onForward }: { canBack: boolean; canForward: boolean; onBack: () => void; onForward: () => void }) {
  return (
    <div className="flex shrink-0 items-center">
      <button className="nav-arrow" disabled={!canBack} onClick={onBack} aria-label="上一步" title="上一步">
        <ChevronLeft size={18} />
      </button>
      <button className="nav-arrow" disabled={!canForward} onClick={onForward} aria-label="下一步" title="下一步">
        <ChevronRight size={18} />
      </button>
    </div>
  );
}

/* ------------------------------ 分頁列 ------------------------------ */

interface TabStripProps {
  /** 第一個分頁永遠是「目前的列表」（專案庫／某專案／總庫／垃圾桶），不可關閉 */
  listLabel: string;
  listIcon: ListTabIcon;
  tabs: ReaderTab[];
  active: string | null;
  refs: Map<string, Reference>;
  onActivateList: () => void;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
}

/** 像檔案管理器／Notion 一樣：上方只放分頁；列表本身也是一個分頁 */
export function TabStrip({ listLabel, listIcon, tabs, active, refs, onActivateList, onActivate, onClose }: TabStripProps) {
  const ListIcon = LIST_ICON[listIcon];
  // 切換分頁時，把目前的分頁捲到看得見的位置（分頁很多、被擠到右邊時）
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    navRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, tabs.length]);
  return (
    <nav ref={navRef} className="tab-scroller" aria-label="分頁" role="tablist">
      <button role="tab" aria-selected={active === null} className={cx('tab', active === null && 'tab-active')} onClick={onActivateList} title={listLabel}>
        <ListIcon size={14} className="shrink-0" />
        <span className="truncate">{listLabel}</span>
      </button>
      {tabs.map((t) => {
        const r = refs.get(t.refId);
        const isActive = active === t.refId;
        const Icon = r?.type === 'website' ? Globe : FileText;
        return (
          <div key={t.refId} role="tab" aria-selected={isActive} className={cx('tab group pr-1', isActive && 'tab-active')}>
            <button className="flex min-w-0 items-center gap-1.5" onClick={() => onActivate(t.refId)} title={r?.title}>
              <Icon size={14} className="shrink-0" />
              <span className="truncate">{r?.title ?? '（已刪除）'}</span>
            </button>
            <button
              // 非作用中的分頁：關閉鈕平常不佔位置（標題多留一點空間），滑過或用鍵盤進入時才出現
              className={cx('tab-close', isActive ? 'opacity-60' : 'hidden group-focus-within:flex group-hover:flex')}
              aria-label="關閉分頁"
              title="關閉分頁（Esc）"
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

/* ------------------------------ 麵包屑 ------------------------------ */

export interface Crumb {
  label: string;
  icon?: ListTabIcon | 'doc';
  onClick?: () => void;
}

/** 左上方的位置路徑：專案庫 / 測試1 / 文獻標題 */
export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <ol className="flex min-w-0 items-center gap-1 text-sm" aria-label="目前位置">
      {items.map((c, i) => {
        const last = i === items.length - 1;
        const Icon = c.icon === 'doc' ? FileText : c.icon ? LIST_ICON[c.icon] : null;
        const content = (
          <>
            {Icon && <Icon size={13} className="shrink-0" />}
            <span className="truncate">{c.label}</span>
          </>
        );
        return (
          <li key={i} className={cx('flex min-w-0 items-center gap-1', last ? 'shrink' : 'shrink-0')}>
            {c.onClick && !last ? (
              <button className="crumb" onClick={c.onClick}>
                {content}
              </button>
            ) : (
              <span className={cx('crumb', last && 'crumb-current')} aria-current={last ? 'page' : undefined}>
                {content}
              </span>
            )}
            {!last && <span className="text-faint">/</span>}
          </li>
        );
      })}
    </ol>
  );
}
