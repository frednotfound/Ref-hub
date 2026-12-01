import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileDown, Loader2, Search, Trash2 } from 'lucide-react';
import { Header } from './components/Header';
import { Lobby } from './components/Lobby';
import { MobileApp } from './components/MobileApp';
import { ProjectView } from './components/ProjectView';
import { ReferenceCard } from './components/ReferenceCard';
import { Breadcrumbs, NavArrows, TabStrip, type Crumb, type ListTabIcon } from './components/TabBar';
import { TrashView } from './components/TrashView';
import { ConfirmHost } from './components/ConfirmDialog';
import { EmptyState } from './components/ui';
import { useHashView, useMediaQuery, viewToHash } from './hooks';
import { startBridgeListener } from './lib/bridge';
import { decodeClip } from './lib/clip';
import { extractPdf } from './lib/pdf';
import { settings, type UiMode } from './lib/settings';
import { registerServiceWorker } from './lib/sw-register';
import { cx, isTypingTarget } from './lib/util';
import { AdderProvider, isPdfFile, useAdder } from './store/adder';
import { LibraryProvider, useLibrary } from './store/library';
import { SyncProvider } from './store/sync';
import { CloudPdfProvider } from './store/cloudPdf';
import { ToastProvider, useToast } from './store/toast';
import { useSearch } from './useSearch';
import type { ReadStatus, ReaderTab, Reference, View } from './types';

const ReaderView = lazy(() => import('./components/ReaderView'));
const SettingsDialog = lazy(() => import('./components/SettingsDialog'));
const StorageDialog = lazy(() => import('./components/StorageDialog'));
const ExtensionDialog = lazy(() => import('./components/ExtensionDialog'));

type DialogKind = 'settings' | 'storage' | 'extension' | null;
const NO_TERMS: string[] = [];

export default function App() {
  return (
    <ToastProvider>
      <LibraryProvider>
        <SyncProvider>
          <CloudPdfProvider>
            <Shell />
          </CloudPdfProvider>
        </SyncProvider>
      </LibraryProvider>
    </ToastProvider>
  );
}

/* -------------------------------------------------------------------------- */

function useExtensionReady(): boolean {
  const [ready, setReady] = useState(() => Boolean(document.documentElement.dataset.litlibExtension));
  useEffect(() => {
    const check = () => {
      if (document.documentElement.dataset.litlibExtension) setReady(true);
    };
    const onMsg = (e: MessageEvent) => {
      if (e.source === window && (e.data as { type?: string })?.type === 'LITLIB_EXTENSION_READY') setReady(true);
    };
    window.addEventListener('message', onMsg);
    const timers = [300, 1000, 2500, 5000].map((ms) => setTimeout(check, ms));
    return () => {
      window.removeEventListener('message', onMsg);
      timers.forEach(clearTimeout);
    };
  }, []);
  return ready;
}

function Shell() {
  const lib = useLibrary();
  const toast = useToast();
  const [view, navigate] = useHashView();
  const [uiMode, setUiMode] = useState<UiMode>(settings.getUiMode());
  const narrow = useMediaQuery('(max-width: 767px)');
  const isMobile = uiMode === 'mobile' || (uiMode === 'auto' && narrow);

  const [query, setQuery] = useState('');
  const [tabs, setTabs] = useState<ReaderTab[]>([]);
  const [activeTab, setActiveTab] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const extensionReady = useExtensionReady();

  // 有新版本時提示（Service Worker）
  useEffect(() => {
    registerServiceWorker((apply) => toast('Ref-Desk 有新版本', { action: { label: '重新整理', run: apply }, duration: 0 }));
  }, [toast]);

  // 切換專案時清除搜尋
  const viewKey = view.kind === 'project' || view.kind === 'ref' ? `${view.kind}:${view.id}` : view.kind;
  const prevKey = useRef(viewKey);
  useEffect(() => {
    if (prevKey.current !== viewKey && view.kind !== 'ref') setQuery('');
    prevKey.current = viewKey;
  }, [viewKey, view.kind]);

  const openRef = useCallback(
    (refId: string, projectId: string | null) => {
      if (isMobile) {
        navigate({ kind: 'ref', id: refId });
        return;
      }
      setTabs((list) => (list.some((t) => t.refId === refId) ? list : [...list, { refId, projectId, scrollTop: 0, page: 1 }]));
      setActiveTab(refId);
    },
    [isMobile, navigate],
  );

  const closeTab = useCallback(
    (refId: string) => {
      const idx = tabs.findIndex((t) => t.refId === refId);
      const next = tabs.filter((t) => t.refId !== refId);
      setTabs(next);
      if (activeTab === refId) setActiveTab(next.length ? next[Math.min(idx, next.length - 1)].refId : null);
    },
    [tabs, activeTab],
  );

  // 已永久刪除的文獻自動關閉分頁
  useEffect(() => {
    const ids = new Set(lib.references.map((r) => r.id));
    if (tabs.some((t) => !ids.has(t.refId))) {
      setTabs((list) => list.filter((t) => ids.has(t.refId)));
      if (activeTab && !ids.has(activeTab)) setActiveTab(null);
    }
  }, [lib.references, tabs, activeTab]);

  /* ---------- 全域快捷鍵 ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = isTypingTarget(e.target);
      if ((e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (e.key === '/' && !typing) {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (e.key === 'Escape') {
        if (typing) {
          (e.target as HTMLElement).blur();
          return;
        }
        if (activeTab) closeTab(activeTab);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeTab, closeTab]);

  /* ---------- PDF-editor 回傳 ---------- */
  const { attachPdf, references } = lib;
  const refsRef = useRef(references);
  refsRef.current = references;
  useEffect(
    () =>
      startBridgeListener(async (docId, blob) => {
        if (!refsRef.current.some((r) => r.id === docId)) return;
        let text: string | undefined;
        try {
          text = (await extractPdf(blob)).text;
        } catch {
          text = undefined;
        }
        try {
          await attachPdf(docId, blob, undefined, text);
        } catch (err) {
          toast(`套用 PDF-editor 的 PDF 失敗：${err instanceof Error ? err.message : String(err)}`, { kind: 'error' });
          return;
        }
        toast('已套用 PDF-editor 編輯後的 PDF', { kind: 'success' });
      }),
    [attachPdf, toast],
  );

  /* ---------- 通知擴充功能目前的專案清單 ---------- */
  useEffect(() => {
    if (!lib.ready) return;
    window.postMessage({ type: 'LITLIB_PROJECTS', projects: lib.projects.map((p) => ({ id: p.id, name: p.name })) }, window.location.origin);
  }, [lib.projects, lib.ready, extensionReady]);

  const currentProjectId = view.kind === 'project' ? view.id : activeTab ? tabs.find((t) => t.refId === activeTab)?.projectId ?? null : null;

  const updateTab = useCallback((refId: string, patch: Partial<ReaderTab>) => {
    setTabs((list) => list.map((t) => (t.refId === refId ? { ...t, ...patch } : t)));
  }, []);

  const refMap = useMemo(() => new Map(lib.references.map((r) => [r.id, r])), [lib.references]);
  const activeTabState = tabs.find((t) => t.refId === activeTab) ?? null;

  /* ---------- 上一步／下一步（記錄「列表位置 + 開啟中的分頁」） ---------- */
  type Loc = { view: View; tab: string | null };
  const locKey = (l: Loc) => `${viewToHash(l.view)}|${l.tab ?? ''}`;
  const hist = useRef<{ stack: Loc[]; index: number }>({ stack: [], index: -1 });
  const [, setHistVersion] = useState(0);
  const currentKey = locKey({ view, tab: activeTab });
  useEffect(() => {
    const h = hist.current;
    const cur = h.stack[h.index];
    if (cur && locKey(cur) === currentKey) return;
    h.stack = [...h.stack.slice(0, h.index + 1), { view, tab: activeTab }].slice(-100);
    h.index = h.stack.length - 1;
    setHistVersion((v) => v + 1);
    // view 與 activeTab 都已包含在 currentKey 之中
  }, [currentKey]);

  const goHistory = (delta: number) => {
    const h = hist.current;
    const i = h.index + delta;
    const loc = h.stack[i];
    if (!loc) return;
    h.index = i;
    setHistVersion((v) => v + 1);
    navigate(loc.view, true);
    if (loc.tab && refMap.has(loc.tab)) {
      const tabId = loc.tab;
      // 分頁若已關閉，重新開啟
      setTabs((list) => (list.some((t) => t.refId === tabId) ? list : [...list, { refId: tabId, projectId: loc.view.kind === 'project' ? loc.view.id : null, scrollTop: 0, page: 1 }]));
      setActiveTab(tabId);
    } else {
      setActiveTab(null);
    }
  };
  const canBack = hist.current.index > 0;
  const canForward = hist.current.index < hist.current.stack.length - 1;

  /* ---------- 分頁列與位置路徑 ---------- */
  const viewProject = view.kind === 'project' ? lib.projects.find((p) => p.id === view.id) : undefined;
  const listTab: { label: string; icon: ListTabIcon } =
    view.kind === 'project'
      ? { label: viewProject?.name ?? '專案', icon: 'folder' }
      : view.kind === 'all'
        ? { label: '全部文獻', icon: 'library' }
        : view.kind === 'trash'
          ? { label: '垃圾桶', icon: 'trash' }
          : { label: '專案庫', icon: 'home' };
  const showList = (v?: View) => {
    setActiveTab(null);
    if (v) navigate(v);
  };
  const crumbs: Crumb[] = [{ label: '專案庫', icon: 'home', onClick: () => showList({ kind: 'lobby' }) }];
  if (view.kind !== 'lobby' && view.kind !== 'ref') crumbs.push({ label: listTab.label, icon: listTab.icon, onClick: () => showList() });
  if (activeTabState) crumbs.push({ label: refMap.get(activeTabState.refId)?.title ?? '', icon: 'doc' });
  else if (view.kind === 'lobby' && query.trim()) crumbs.push({ label: `搜尋「${query.trim()}」` });
  const trashCount = lib.references.length - lib.active.length;

  const setMode = (m: UiMode) => {
    setUiMode(m);
    settings.setUiMode(m);
  };

  const dialogs = (
    <Suspense fallback={null}>
      {dialog === 'settings' && (
        <SettingsDialog
          onClose={() => setDialog(null)}
          onOpenStorage={() => setDialog('storage')}
          onOpenExtension={() => setDialog('extension')}
          uiMode={uiMode}
          onUiMode={setMode}
        />
      )}
      {dialog === 'storage' && <StorageDialog onClose={() => setDialog(null)} />}
      {dialog === 'extension' && <ExtensionDialog ready={extensionReady} onClose={() => setDialog(null)} />}
    </Suspense>
  );

  return (
    <AdderProvider onOpen={openRef}>
      <ClipAndDrop
        currentProjectId={currentProjectId}
        activeRefId={activeTab}
        view={view}
        navigate={navigate}
        openRef={openRef}
      />
      {isMobile ? (
        <div className="h-dvh">
          <MobileApp view={view} navigate={navigate} query={query} setQuery={setQuery} onDesktop={() => setMode('desktop')} onSettings={() => setDialog('settings')} />
        </div>
      ) : (
        <div className="flex h-dvh flex-col">
          <Header
            ref={searchRef}
            nav={<NavArrows canBack={canBack} canForward={canForward} onBack={() => goHistory(-1)} onForward={() => goHistory(1)} />}
            tabs={
              <TabStrip
                listLabel={listTab.label}
                listIcon={listTab.icon}
                tabs={tabs}
                active={activeTab}
                refs={refMap}
                onActivateList={() => setActiveTab(null)}
                onActivate={setActiveTab}
                onClose={closeTab}
              />
            }
            crumbs={<Breadcrumbs items={crumbs} />}
            query={query}
            onQuery={(q) => {
              setQuery(q);
              if (q && activeTab) setActiveTab(null);
            }}
            scopeLabel={view.kind === 'project' ? '此專案' : '全部文獻'}
            onHome={() => {
              setActiveTab(null);
              navigate({ kind: 'lobby' });
            }}
            onSettings={() => setDialog('settings')}
            onStorage={() => setDialog('storage')}
            onExtension={() => setDialog('extension')}
            extensionReady={extensionReady}
          />
          <main className="min-h-0 flex-1 overflow-y-auto">
            {activeTabState ? (
              <Suspense
                fallback={
                  <div className="flex h-full items-center justify-center text-muted">
                    <Loader2 className="animate-spin" />
                  </div>
                }
              >
                <ReaderView
                  key={activeTabState.refId}
                  tab={activeTabState}
                  isMobile={false}
                  onTabState={(p) => updateTab(activeTabState.refId, p)}
                  onSearch={(q) => {
                    setQuery(q);
                    setActiveTab(null);
                  }}
                />
              </Suspense>
            ) : view.kind === 'project' ? (
              <ProjectView projectId={view.id} query={query} navigate={navigate} openRef={openRef} onSearch={setQuery} />
            ) : view.kind === 'all' ? (
              <ProjectView projectId={null} query={query} navigate={navigate} openRef={openRef} onSearch={setQuery} />
            ) : view.kind === 'trash' ? (
              <TrashView navigate={navigate} />
            ) : query.trim() ? (
              <GlobalResults query={query} openRef={openRef} onSearch={setQuery} />
            ) : (
              <Lobby navigate={navigate} />
            )}
          </main>

          {/* 左下角圓形垃圾桶（閱讀分頁中隱藏，避免遮住 PDF） */}
          {!activeTabState && (
            <button
              className={cx('trash-fab', view.kind === 'trash' && 'trash-fab-active')}
              onClick={() => showList({ kind: 'trash' })}
              title={`垃圾桶（${trashCount} 篇）`}
              aria-label={`垃圾桶，${trashCount} 篇`}
            >
              <Trash2 size={18} />
              {trashCount > 0 && <span className="trash-fab-badge">{trashCount > 99 ? '99+' : trashCount}</span>}
            </button>
          )}
        </div>
      )}
      {dialogs}
      <ConfirmHost />
    </AdderProvider>
  );
}

/* -------------------------------------------------------------------------- */

function GlobalResults({ query, openRef, onSearch }: { query: string; openRef: (id: string, pid: string | null) => void; onSearch: (q: string) => void }) {
  const lib = useLibrary();
  const search = useSearch(lib.active, query);
  const list = search ? lib.active.filter((r) => search.ids.has(r.id)) : [];
  /** 陣列要跨渲染保持同一個，卡片的 memo 才有效 */
  const namesByRef = useMemo(() => {
    const names = new Map(lib.projects.map((p) => [p.id, p.name]));
    return new Map(lib.active.map((r) => [r.id, r.projectIds.map((id) => names.get(id) ?? '').filter(Boolean)]));
  }, [lib.active, lib.projects]);
  const { updateReference } = lib;
  const handleOpen = useCallback((r: Reference) => openRef(r.id, r.projectIds[0] ?? null), [openRef]);
  const handleStatus = useCallback((r: Reference, s: ReadStatus) => void updateReference(r.id, { status: s }), [updateReference]);
  const handleTag = useCallback((t: string) => onSearch(`#${t}`), [onSearch]);
  return (
    <div className="mx-auto max-w-5xl space-y-2.5 px-4 py-5 sm:px-6">
      <p className="text-sm text-muted tabular-nums">在全部文獻中找到 {list.length} 篇</p>
      {list.map((r) => (
        <ReferenceCard
          key={r.id}
          r={r}
          terms={search?.terms ?? NO_TERMS}
          snippet={search?.snippets.get(r.id)}
          hasLocalPdf={lib.pdfIds.has(r.id)}
          projectNames={namesByRef.get(r.id)}
          onOpen={handleOpen}
          onStatus={handleStatus}
          onTagClick={handleTag}
        />
      ))}
      {!list.length && (
        <EmptyState icon={<Search size={20} />} title="沒有符合的文獻">
          試試 <code>OR</code>／<code>或</code> 放寬條件，或移除 <code>-排除詞</code>
        </EmptyState>
      )}
    </div>
  );
}

/** 處理擴充功能的 ?clip= 參數，以及整個視窗的 PDF 拖放 */
function ClipAndDrop({
  currentProjectId,
  activeRefId,
  view,
  navigate,
  openRef,
}: {
  currentProjectId: string | null;
  activeRefId: string | null;
  view: View;
  navigate: (v: View) => void;
  openRef: (id: string, pid: string | null) => void;
}) {
  const lib = useLibrary();
  const adder = useAdder();
  const toast = useToast();
  const [dragging, setDragging] = useState(false);
  const handled = useRef(false);

  useEffect(() => {
    if (!lib.ready || handled.current) return;
    const params = new URLSearchParams(window.location.search);
    const clip = params.get('clip');
    if (!clip) return;
    handled.current = true;
    // 立即清除網址列參數，避免重新整理時重複入庫
    params.delete('clip');
    const rest = params.toString();
    history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`);
    void (async () => {
      const payload = await decodeClip(clip);
      if (!payload) {
        toast('無法解析小工具傳來的資料', { kind: 'error' });
        return;
      }
      const res = await adder.addFromClip(payload);
      if (!res) return;
      navigate(res.projectId ? { kind: 'project', id: res.projectId } : { kind: 'all' });
      openRef(res.ref.id, res.projectId);
    })();
  }, [lib.ready, adder, navigate, openRef, toast]);

  const depth = useRef(0);
  useEffect(() => {
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current++;
      setDragging(true);
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (!depth.current) setDragging(false);
    };
    const onOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setDragging(false);
      const files = Array.from(e.dataTransfer?.files ?? []).filter(isPdfFile);
      if (!files.length) {
        toast('只支援 PDF 檔案', { kind: 'error' });
        return;
      }
      // 閱讀器中且該文獻尚無 PDF → 直接附加
      if (activeRefId && !lib.pdfIds.has(activeRefId) && files.length === 1) {
        void lib.attachPdf(activeRefId, files[0], files[0].name).then(
          () => toast('已附加 PDF', { kind: 'success' }),
          (err) => toast(`附加 PDF 失敗：${err instanceof Error ? err.message : String(err)}`, { kind: 'error' }),
        );
        return;
      }
      if (view.kind === 'lobby' || view.kind === 'trash') navigate({ kind: 'all' });
      void adder.addPdfFiles(files, currentProjectId);
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [activeRefId, adder, currentProjectId, lib, navigate, toast, view.kind]);

  if (!dragging) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[90] flex animate-fade-in items-center justify-center bg-brand-600/10 p-6 backdrop-blur-[1px]">
      <div className="flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-brand-500 bg-surface/95 px-10 py-8 text-brand-700 shadow-xl">
        <FileDown size={32} />
        <p className="font-semibold">放開以加入 PDF</p>
        <p className="text-sm text-muted">
          {activeRefId && !lib.pdfIds.has(activeRefId)
            ? '將附加到目前開啟的文獻'
            : currentProjectId
              ? `加入「${lib.projects.find((p) => p.id === currentProjectId)?.name ?? '專案'}」`
              : '加入全部文獻總庫'}
        </p>
      </div>
    </div>
  );
}
