import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  ClipboardCopy,
  Cloud,
  CloudDownload,
  ExternalLink,
  FileText,
  FolderOpen,
  Languages,
  Library,
  Loader2,
  Monitor,
  NotebookPen,
  RefreshCw,
  Search,
  Settings,
  X,
} from 'lucide-react';
import { citeNarrative, citeParenthetical } from '../lib/apa';
import { copyText } from '../lib/clipboard';
import { linkOf } from '../lib/exporters';
import { authorsLine, cx, formatBytes, nowIso, uid } from '../lib/util';
import { useCloudPdf } from '../store/cloudPdf';
import { useLibrary } from '../store/library';
import { useSync } from '../store/sync';
import { useToast } from '../store/toast';
import { useSearch } from '../useSearch';
import type { Reference, View } from '../types';
import { SidePanel } from './SidePanel';
import { CloudThumb } from './CloudThumb';
import { Hl, StatusPill } from './ui';

const PdfViewer = lazy(() => import('./PdfViewer'));

function MobileRefRow({ r, terms, snippet, onOpen }: { r: Reference; terms: string[]; snippet?: { source: string; text: string }; onOpen: () => void }) {
  return (
    <button className="card flex w-full items-start gap-3 p-4 text-left active:bg-stone-50" onClick={onOpen}>
      <div className="min-w-0 flex-1">
        <p className="text-base leading-snug font-medium">
          <Hl text={r.title} terms={terms} />
        </p>
        <p className="mt-1 truncate text-sm text-muted">{[authorsLine(r.authors, r.language, 2), r.year, r.journal || r.siteName].filter(Boolean).join(' · ')}</p>
        {snippet && (
          <p className="mt-1 line-clamp-2 text-xs text-stone-500">
            <Hl text={snippet.text} terms={terms} />
          </p>
        )}
      </div>
      <div className="flex flex-col items-end gap-2">
        <StatusPill status={r.status} />
        <ChevronRight size={18} className="text-faint" />
      </div>
    </button>
  );
}

function MobileLoading() {
  return (
    <div className="flex items-center justify-center gap-2 p-8 text-sm text-muted" role="status">
      <Loader2 size={16} className="animate-spin" /> 載入中…
    </div>
  );
}

function MobileDetail({ r, onBack }: { r: Reference; onBack: () => void }) {
  const lib = useLibrary();
  const toast = useToast();
  const cloud = useCloudPdf();
  const hasLocal = lib.pdfIds.has(r.id);
  const inCloud = !hasLocal && Boolean(r.cloudPdf);
  const hasDoc = hasLocal || inCloud || Boolean(r.snapshotText);
  const busy = cloud.downloading.has(r.id);
  // paper-digest 中文摘要（附屬 PDF）
  const hasDigest = Boolean(r.digest);
  const hasLocalDigest = lib.digestIds.has(r.id);
  const digestVersion = lib.digestVersions[r.id] ?? 0;
  const digestBusy = cloud.downloading.has(`digest:${r.id}`);
  const [digestBlob, setDigestBlob] = useState<Blob | null>(null);
  const [pane, setPane] = useState<'notes' | 'doc' | 'digest'>('notes');
  const [blob, setBlob] = useState<Blob | null>(null);
  const [failed, setFailed] = useState(false);
  const [jump, setJump] = useState<{ page: number; nonce: number }>();
  const link = linkOf(r);

  useEffect(() => {
    if (pane !== 'doc' || !hasLocal || blob || failed) return;
    lib.getPdf(r.id).then(
      (x) => (x?.blob ? setBlob(x.blob) : setFailed(true)),
      () => setFailed(true),
    );
  }, [pane, hasLocal, blob, failed, lib, r.id]);

  useEffect(() => {
    if (pane !== 'digest' || !hasLocalDigest) return;
    let alive = true;
    lib.getDigest(r.id).then(
      (x) => alive && setDigestBlob(x?.blob ?? null),
      () => alive && setDigestBlob(null),
    );
    return () => {
      alive = false;
    };
  }, [pane, hasLocalDigest, digestVersion, lib, r.id]);

  const copy = async (t: string) => {
    await copyText(t);
    toast(`已複製：${t}`, { kind: 'success' });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-line bg-surface px-2 py-2">
        <button className="btn-icon h-11 w-11" aria-label="返回" onClick={onBack}>
          <ArrowLeft size={20} />
        </button>
        <p className="min-w-0 flex-1 truncate text-sm font-medium">{r.title}</p>
      </div>
      <div className="grid grid-cols-2 gap-2 border-b border-line bg-surface p-3">
        {link ? (
          <a className="btn-primary col-span-2 h-12 text-base" href={link} target="_blank" rel="noreferrer">
            <ExternalLink size={18} /> 開啟原文{r.doi ? '（DOI）' : ''}
          </a>
        ) : null}
        <button className="btn-secondary h-11" onClick={() => void copy(citeParenthetical(r))}>
          <ClipboardCopy size={15} /> 括弧引用
        </button>
        <button className="btn-secondary h-11" onClick={() => void copy(citeNarrative(r))}>
          <ClipboardCopy size={15} /> 敘述引用
        </button>
      </div>
      {(hasDoc || hasDigest) && (
        <div className={cx('grid border-b border-line bg-surface p-1', hasDoc && hasDigest ? 'grid-cols-3' : 'grid-cols-2')}>
          <button className={cx('btn h-11', pane === 'notes' ? 'bg-brand-50 text-brand-700' : 'text-stone-500')} onClick={() => setPane('notes')}>
            <NotebookPen size={15} /> 筆記
          </button>
          {hasDoc && (
            <button className={cx('btn h-11', pane === 'doc' ? 'bg-brand-50 text-brand-700' : 'text-stone-500')} onClick={() => setPane('doc')}>
              <FileText size={15} /> {hasLocal || inCloud ? 'PDF' : '快照'}
            </button>
          )}
          {hasDigest && (
            <button className={cx('btn h-11', pane === 'digest' ? 'bg-brand-50 text-brand-700' : 'text-stone-500')} onClick={() => setPane('digest')}>
              <Languages size={15} /> 摘要
            </button>
          )}
        </div>
      )}
      <div className="min-h-0 flex-1">
        {pane === 'digest' && hasDigest ? (
          hasLocalDigest ? (
            digestBlob ? (
              <Suspense fallback={<MobileLoading />}>
                <PdfViewer
                  key={`digest:${digestVersion}`}
                  blob={digestBlob}
                  onPageAnchor={
                    hasLocal || inCloud
                      ? (page) => {
                          setJump({ page, nonce: Date.now() });
                          setPane('doc');
                        }
                      : undefined
                  }
                />
              </Suspense>
            ) : (
              <MobileLoading />
            )
          ) : r.digest?.cloud ? (
            <div className="flex h-full flex-col items-center justify-center gap-4 bg-stone-50 p-6 text-center">
              <Languages size={32} className="text-stone-300" />
              <button className="btn-primary px-5 py-3 text-base" disabled={digestBusy} onClick={() => void cloud.downloadDigest(r)}>
                {digestBusy ? <Loader2 size={18} className="animate-spin" /> : <CloudDownload size={18} />}
                {digestBusy ? '下載中…' : `載入摘要（${formatBytes(r.digest.cloud.size)}）`}
              </button>
              <p className="text-xs text-muted">下載後會存在這支手機，下次打開不用再下載</p>
            </div>
          ) : (
            <p className="p-8 text-center text-sm text-muted">摘要存放在另一台裝置，尚未上傳雲端</p>
          )
        ) : pane === 'notes' || !hasDoc ? (
          <SidePanel
            r={r}
            projectId={null}
            readOnly
            onJump={(page) => {
              setJump({ page, nonce: Date.now() });
              if (hasLocal || inCloud) setPane('doc');
            }}
          />
        ) : hasLocal ? (
          blob ? (
            <Suspense fallback={<MobileLoading />}>
              <PdfViewer
                blob={blob}
                jump={jump}
                onJumped={() => setJump(undefined)}
                onQuote={(s) => {
                  lib.updateReferences([r.id], (cur) => ({ quotes: [...cur.quotes, { id: uid(), text: s.text, page: s.page, createdAt: nowIso() }] }));
                  toast('已存為引用句', { kind: 'success' });
                }}
              />
            </Suspense>
          ) : failed ? (
            <p className="p-8 text-center text-sm text-muted">無法讀取 PDF</p>
          ) : (
            <MobileLoading />
          )
        ) : inCloud && r.cloudPdf ? (
          // 先看縮圖，點了才下載完整 PDF
          <div className="flex h-full flex-col items-center justify-center gap-4 overflow-y-auto bg-stone-50 p-6 text-center">
            <CloudThumb r={r} className="w-56" onClick={busy ? undefined : () => void cloud.downloadPdf(r)} />
            <button className="btn-primary px-5 py-3 text-base" disabled={busy} onClick={() => void cloud.downloadPdf(r)}>
              {busy ? <Loader2 size={18} className="animate-spin" /> : <CloudDownload size={18} />}
              {busy ? '下載中…' : `載入 PDF（${formatBytes(r.cloudPdf.size)}）`}
            </button>
            <p className="text-xs text-muted">下載後會存在這支手機，下次打開不用再下載</p>
          </div>
        ) : (
          <div className="h-full overflow-y-auto bg-stone-50 p-4">
            <article className="rounded-xl bg-surface p-5 font-serif text-base leading-8 whitespace-pre-wrap">{r.snapshotText}</article>
          </div>
        )}
      </div>
    </div>
  );
}

interface Props {
  view: View;
  navigate: (v: View) => void;
  query: string;
  setQuery: (q: string) => void;
  onDesktop: () => void;
  onSettings: () => void;
}

/** 手機版：單手好滑的唯讀查詢優先介面 */
export function MobileApp({ view, navigate, query, setQuery, onDesktop, onSettings }: Props) {
  const lib = useLibrary();
  const sync = useSync();
  const projectId = view.kind === 'project' ? view.id : null;
  const project = projectId ? lib.projects.find((p) => p.id === projectId) : null;
  const scoped = useMemo(() => (projectId ? lib.active.filter((r) => r.projectIds.includes(projectId)) : lib.active), [lib.active, projectId]);
  const search = useSearch(scoped, query);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    lib.active.forEach((r) => r.projectIds.forEach((id) => m.set(id, (m.get(id) ?? 0) + 1)));
    return m;
  }, [lib.active]);

  if (view.kind === 'ref') {
    const r = lib.references.find((x) => x.id === view.id);
    if (r) return <MobileDetail r={r} onBack={() => history.back()} />;
  }

  const list = search ? scoped.filter((r) => search.ids.has(r.id)) : scoped;
  const sorted = [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const showList = Boolean(search) || view.kind === 'project' || view.kind === 'all';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="sticky top-0 z-20 border-b border-line bg-surface/95 px-4 pt-[max(env(safe-area-inset-top),12px)] pb-3 backdrop-blur">
        <div className="mb-3 flex items-center gap-2">
          {showList && !search ? (
            <button className="btn-icon -ml-2 h-11 w-11" aria-label="返回" onClick={() => navigate({ kind: 'lobby' })}>
              <ArrowLeft size={20} />
            </button>
          ) : null}
          <h1 className="min-w-0 flex-1 truncate text-xl font-semibold">{project ? project.name : view.kind === 'all' ? '全部文獻' : 'Ref-Desk'}</h1>
          {sync.enabled && (
            <button className="btn-icon h-11 w-11" aria-label="同步" onClick={() => void sync.syncNow()}>
              {sync.status === 'syncing' ? <RefreshCw size={18} className="animate-spin" /> : <Cloud size={18} className={sync.status === 'idle' ? 'text-brand-600' : 'text-amber-600'} />}
            </button>
          )}
          <button className="btn-icon h-11 w-11" aria-label="設定" onClick={onSettings}>
            <Settings size={18} />
          </button>
        </div>
        <div className="flex items-center gap-2 rounded-2xl bg-stone-100 px-4 py-3">
          <Search size={18} className="shrink-0 text-faint" />
          <input
            className="input-bare text-base"
            type="search"
            enterKeyHint="search"
            placeholder={project ? `搜尋「${project.name}」` : '搜尋標題、作者、筆記、全文…'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button className="-my-3 -mr-3 flex h-11 w-11 shrink-0 items-center justify-center text-muted" aria-label="清除" onClick={() => setQuery('')}>
              <X size={18} />
            </button>
          )}
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-4 pb-[max(env(safe-area-inset-bottom),16px)]">
        {sync.status === 'needs-auth' && (
          <button className="mb-3 w-full rounded-xl bg-amber-50 p-3 text-left text-sm text-amber-800" onClick={() => void sync.syncNow()}>
            雲端授權已過期，點此重新登入以取得最新書目
          </button>
        )}
        {showList ? (
          <div className="space-y-2.5">
            {search && <p className="text-xs text-muted">找到 {sorted.length} 篇</p>}
            {sorted.map((r) => (
              <MobileRefRow key={r.id} r={r} terms={search?.terms ?? []} snippet={search?.snippets.get(r.id)} onOpen={() => navigate({ kind: 'ref', id: r.id })} />
            ))}
            {!sorted.length && (
              <p className="py-12 text-center text-sm leading-6 text-muted">
                {search ? '沒有符合的文獻。試試換個關鍵字，或用「或」放寬條件。' : '這裡還沒有文獻。在電腦上加入後，同步就會出現在這裡。'}
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <button className="card flex w-full items-center gap-4 p-5 text-left active:bg-stone-50" onClick={() => navigate({ kind: 'all' })}>
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
                <Library size={22} />
              </span>
              <span className="flex-1">
                <span className="block text-base font-semibold">全部文獻</span>
                <span className="text-sm text-muted">{lib.active.length} 篇</span>
              </span>
              <ChevronRight className="text-faint" />
            </button>
            {lib.projects.map((p) => (
              <button key={p.id} className="card flex w-full items-center gap-4 p-5 text-left active:bg-stone-50" onClick={() => navigate({ kind: 'project', id: p.id })}>
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-stone-100 text-stone-600">
                  <FolderOpen size={22} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold">{p.name}</span>
                  <span className="text-sm text-muted">{counts.get(p.id) ?? 0} 篇</span>
                </span>
                <ChevronRight className="text-faint" />
              </button>
            ))}
            {!lib.projects.length && !lib.active.length && (
              <p className="py-10 text-center text-sm leading-6 text-muted">
                還沒有資料。請在電腦上整理文獻，並在「設定」中登入同一個 Google 帳號同步。
              </p>
            )}
            <button className="btn-ghost mx-auto mt-6 flex" onClick={onDesktop}>
              <Monitor size={15} /> 切換到完整版
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
