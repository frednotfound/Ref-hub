import { forwardRef, useState, type ReactNode } from 'react';
import { BookOpen, Cloud, CloudOff, HardDrive, HelpCircle, Puzzle, RefreshCw, Search, Settings, X } from 'lucide-react';
import { cx } from '../lib/util';
import { useSync } from '../store/sync';

interface Props {
  /** 上一步／下一步按鈕 */
  nav: ReactNode;
  /** 分頁列 */
  tabs: ReactNode;
  /** 第二列左側的位置路徑 */
  crumbs: ReactNode;
  query: string;
  onQuery: (q: string) => void;
  onFocusSearch: () => void;
  scopeLabel: string;
  onHome: () => void;
  onSettings: () => void;
  onStorage: () => void;
  onExtension: () => void;
  extensionReady: boolean;
}

function SyncBadge({ onClick }: { onClick: () => void }) {
  const sync = useSync();
  if (!sync.enabled) {
    return (
      <button className="btn-icon" title="尚未啟用雲端同步" onClick={onClick}>
        <CloudOff size={17} />
      </button>
    );
  }
  const title = { off: '', idle: '已同步', syncing: '同步中…', error: `同步失敗：${sync.error ?? ''}`, 'needs-auth': '需要重新登入 Google' }[sync.status];
  return (
    <button className="btn-icon" title={title} onClick={() => (sync.status === 'needs-auth' ? void sync.syncNow() : onClick())}>
      {sync.status === 'syncing' ? (
        <RefreshCw size={17} className="animate-spin text-brand-600" />
      ) : (
        <Cloud size={17} className={cx(sync.status === 'idle' && 'text-brand-600', sync.status === 'error' && 'text-red-600', sync.status === 'needs-auth' && 'text-amber-600')} />
      )}
    </button>
  );
}

const HELP: Array<[string, string]> = [
  ['臨床試驗 腎功能', '空白／AND／且：同時包含'],
  ['阿斯匹靈 或 Aspirin', 'OR／或／|：任一包含'],
  ['癌細胞 -動物實驗', '-／NOT／排除：排除'],
  ['(A | B) 且 C', '括號可組合條件'],
  ['"drug delivery"', '引號：完整片語'],
  ['#機轉', '#標籤：只找有這個標籤的文獻（點卡片上的標籤也可以）'],
];

export const Header = forwardRef<HTMLInputElement, Props>(function Header(
  { nav, tabs, crumbs, query, onQuery, onFocusSearch, scopeLabel, onHome, onSettings, onStorage, onExtension, extensionReady },
  ref,
) {
  const [help, setHelp] = useState(false);
  return (
    <header className="z-30 shrink-0 border-b border-line bg-chrome">
      {/* 第一列：Logo、上一步／下一步、分頁、搜尋、工具 */}
      <div className="tab-row flex h-11 items-stretch gap-2 pr-3 pl-3">
        <button className="flex shrink-0 items-center gap-2 rounded-md pr-1.5" onClick={onHome} title="Ref-Desk 專案庫" aria-label="Ref-Desk，回到專案庫">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-white">
            <BookOpen size={15} />
          </span>
          {/* 中等寬度時只留圖示，把空間讓給分頁 */}
          <span className="hidden text-base font-semibold tracking-tight text-ink lg:inline">Ref-Desk</span>
        </button>
        <div className="flex items-center">{nav}</div>
        {tabs}

        <div className="relative my-1.5 flex w-48 shrink-0 items-center gap-1.5 rounded-md border border-line bg-surface pr-1 pl-2.5 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15 lg:w-64 xl:w-80">
        <Search size={16} className="shrink-0 text-faint" />
        <input
          ref={ref}
          className="input-bare py-0.5 text-sm"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          placeholder={`搜尋${scopeLabel}…`}
          value={query}
          onFocus={onFocusSearch}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              if (query) onQuery('');
              else e.currentTarget.blur();
            }
          }}
        />
        {query ? (
          <button className="press flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted hover:bg-stone-100 hover:text-ink" aria-label="清除搜尋" onClick={() => onQuery('')}>
            <X size={15} />
          </button>
        ) : (
          <span className="hidden shrink-0 items-center gap-1 xl:flex">
            <kbd className="kbd">/</kbd>
          </span>
        )}
        <button
          className="press flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted hover:bg-stone-100 hover:text-ink"
          aria-label="搜尋語法說明"
          aria-expanded={help}
          onClick={() => setHelp((h) => !h)}
        >
          <HelpCircle size={15} />
        </button>
        {help && (
          <div className="absolute top-full right-0 z-40 mt-2 w-80 animate-slide-in rounded-xl border border-line bg-surface p-3 text-xs leading-5 shadow-xl" onMouseLeave={() => setHelp(false)}>
            <p className="mb-2 font-semibold">搜尋語法</p>
            <ul className="space-y-1.5">
              {HELP.map(([ex, desc]) => (
                <li key={ex} className="flex flex-col">
                  <button className="self-start rounded bg-stone-100 px-1.5 py-0.5 font-mono hover:bg-brand-50" onClick={() => onQuery(ex)}>
                    {ex}
                  </button>
                  <span className="text-muted">{desc}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-muted">中文支援跨字順序模糊比對（「微脂體包覆」可找到「微脂體藥物包覆技術」），英文容許拼字誤差；範圍涵蓋標題、作者、筆記、引用句與 PDF 全文。</p>
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <SyncBadge onClick={onSettings} />
        <button className="btn-icon relative" title={extensionReady ? '瀏覽器小工具已就緒' : '安裝瀏覽器小工具'} onClick={onExtension}>
          <Puzzle size={17} />
          {extensionReady && <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-emerald-500" />}
        </button>
        <button className="btn-icon" title="儲存空間" onClick={onStorage}>
          <HardDrive size={17} />
        </button>
        <button className="btn-icon" title="設定與備份" onClick={onSettings}>
          <Settings size={17} />
        </button>
      </div>
      </div>

      {/* 第二列：目前位置 */}
      <div className="flex h-9 items-center bg-surface px-4">{crumbs}</div>
    </header>
  );
});
