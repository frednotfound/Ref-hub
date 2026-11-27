import { lazy, Suspense, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCheck,
  Copy,
  FileOutput,
  FolderMinus,
  LayoutList,
  Pencil,
  Search,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { useAdder } from '../store/adder';
import { useLibrary } from '../store/library';
import { useToast } from '../store/toast';
import { settings, type SortKey } from '../lib/settings';
import { cx } from '../lib/util';
import { useSearch } from '../useSearch';
import type { ReadStatus, Reference, View } from '../types';
import { MatrixTable } from './MatrixTable';
import { ReferenceCard } from './ReferenceCard';
import { SmartAddBar } from './SmartAddBar';
import { EmptyState, ProjectMenu, SkeletonCard, STATUS_LABEL, STATUS_ORDER } from './ui';

const SourcesDialog = lazy(() => import('./SourcesDialog'));

const SORTERS: Record<SortKey, { label: string; fn: (a: Reference, b: Reference) => number }> = {
  updated: { label: '最近更新', fn: (a, b) => b.updatedAt.localeCompare(a.updatedAt) },
  created: { label: '加入時間', fn: (a, b) => b.createdAt.localeCompare(a.createdAt) },
  year: { label: '出版年', fn: (a, b) => (b.year || '0').localeCompare(a.year || '0') },
  title: { label: '標題', fn: (a, b) => a.title.localeCompare(b.title, 'zh-Hant') },
};

interface Props {
  /** null = 全部文獻總庫 */
  projectId: string | null;
  query: string;
  navigate: (v: View) => void;
  openRef: (refId: string, projectId: string | null) => void;
}

export function ProjectView({ projectId, query, navigate, openRef }: Props) {
  const lib = useLibrary();
  const { pending } = useAdder();
  const toast = useToast();
  const project = projectId ? lib.projects.find((p) => p.id === projectId) ?? null : null;

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [statusFilter, setStatusFilter] = useState<ReadStatus | 'all'>('all');
  const [sort, setSort] = useState<SortKey>(settings.getSort());
  const [mode, setMode] = useState<'list' | 'matrix'>('list');
  const [editing, setEditing] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);

  const scoped = useMemo(
    () => (projectId ? lib.active.filter((r) => r.projectIds.includes(projectId)) : lib.active),
    [lib.active, projectId],
  );
  const search = useSearch(scoped, query);
  const visible = useMemo(() => {
    let list = search ? scoped.filter((r) => search.ids.has(r.id)) : scoped;
    if (statusFilter !== 'all') list = list.filter((r) => r.status === statusFilter);
    return [...list].sort(SORTERS[sort].fn);
  }, [scoped, search, statusFilter, sort]);

  const projectName = (id: string) => lib.projects.find((p) => p.id === id)?.name ?? '';
  const myPending = pending.filter((p) => p.projectId === projectId);
  const counts = useMemo(() => {
    const c: Record<ReadStatus, number> = { unread: 0, reading: 0, cited: 0 };
    scoped.forEach((r) => c[r.status]++);
    return c;
  }, [scoped]);

  if (projectId && !project) {
    return (
      <EmptyState icon={<X size={20} />} title="找不到這個專案">
        <button className="btn-secondary mt-3" onClick={() => navigate({ kind: 'lobby' })}>
          回到專案庫
        </button>
      </EmptyState>
    );
  }

  const ids = [...selected].filter((id) => scoped.some((r) => r.id === id));
  const allSelected = visible.length > 0 && visible.every((r) => selected.has(r.id));
  const clear = () => setSelected(new Set());
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const trashWithUndo = (targets: string[]) => {
    lib.trash(targets);
    clear();
    toast(`已將 ${targets.length} 篇移到垃圾桶`, { action: { label: '復原', run: () => lib.restore(targets) } });
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-5 sm:px-6">
      {/* ---------- 標題列 ---------- */}
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <button className="btn-icon mt-0.5" aria-label="回到專案庫" onClick={() => navigate({ kind: 'lobby' })}>
          <ArrowLeft size={18} />
        </button>
        <div className="min-w-0 flex-1">
          {editing && project ? (
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                lib.updateProject(project.id, {
                  name: String(fd.get('name') || project.name).trim(),
                  description: String(fd.get('desc') || '').trim() || undefined,
                });
                setEditing(false);
              }}
            >
              <input name="name" autoFocus className="input text-base font-semibold" defaultValue={project.name} />
              <input name="desc" className="input" defaultValue={project.description} placeholder="專案描述" />
              <div className="flex gap-2">
                <button className="btn-primary">儲存</button>
                <button type="button" className="btn-ghost" onClick={() => setEditing(false)}>
                  取消
                </button>
                <button
                  type="button"
                  className="btn-danger ml-auto"
                  onClick={() => {
                    if (!confirm(`確定刪除專案「${project.name}」？\n（文獻不會被刪除，仍保留在總庫與其他專案中）`)) return;
                    lib.deleteProject(project.id);
                    navigate({ kind: 'lobby' });
                  }}
                >
                  <Trash2 size={15} /> 刪除專案
                </button>
              </div>
            </form>
          ) : (
            <>
              <h1 className="flex items-center gap-2 text-xl font-semibold">
                <span className="truncate">{project ? project.name : '全部文獻總庫'}</span>
                {project && (
                  <button className="btn-icon h-7 w-7" aria-label="編輯專案" onClick={() => setEditing(true)}>
                    <Pencil size={14} />
                  </button>
                )}
              </h1>
              <p className="text-sm text-muted">
                {project?.description ? `${project.description} · ` : ''}
                {scoped.length} 篇 · 已讀 {counts.reading + counts.cited} · 已引用 {counts.cited}
              </p>
            </>
          )}
        </div>
        {!editing && (
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-line bg-surface p-0.5">
              <button className={cx('btn px-2 py-1', mode === 'list' && 'bg-stone-100')} title="清單" onClick={() => setMode('list')}>
                <LayoutList size={15} />
              </button>
              <button className={cx('btn px-2 py-1', mode === 'matrix' && 'bg-stone-100')} title="比較矩陣" onClick={() => setMode('matrix')}>
                <Table2 size={15} />
              </button>
            </div>
            <button className="btn-primary" onClick={() => setSourcesOpen(true)}>
              <FileOutput size={15} /> 產出資料來源
            </button>
          </div>
        )}
      </div>

      <SmartAddBar projectId={projectId} />

      {/* ---------- 篩選列 ---------- */}
      <div className="mt-4 mb-3 flex flex-wrap items-center gap-2">
        <button className={cx('chip', statusFilter === 'all' && 'chip-active')} onClick={() => setStatusFilter('all')}>
          全部 {scoped.length}
        </button>
        {STATUS_ORDER.map((s) => (
          <button key={s} className={cx('chip', statusFilter === s && 'chip-active')} onClick={() => setStatusFilter(s)}>
            {STATUS_LABEL[s]} {counts[s]}
          </button>
        ))}
        {search && (
          <span className="chip border-amber-300 bg-amber-50 text-amber-800">
            <Search size={11} /> 搜尋到 {visible.length} 篇
          </span>
        )}
        <select
          className="ml-auto rounded-lg border border-line bg-surface px-2 py-1 text-xs"
          value={sort}
          onChange={(e) => {
            const v = e.target.value as SortKey;
            setSort(v);
            settings.setSort(v);
          }}
        >
          {(Object.keys(SORTERS) as SortKey[]).map((k) => (
            <option key={k} value={k}>
              依{SORTERS[k].label}
            </option>
          ))}
        </select>
      </div>

      {/* ---------- 批次操作列 ---------- */}
      {ids.length > 0 && (
        <div className="sticky top-0 z-20 mb-3 flex animate-slide-in flex-wrap items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2 shadow-sm">
          <span className="text-sm font-medium text-brand-700">已選 {ids.length} 篇</span>
          <ProjectMenu
            label="複製到…"
            icon={<Copy size={15} />}
            projects={lib.projects}
            exclude={projectId}
            onPick={(pid) => {
              lib.copyToProject(ids, pid);
              toast(`已複製 ${ids.length} 篇到「${projectName(pid)}」（PDF 共用，不佔額外空間）`, { kind: 'success' });
              clear();
            }}
            onCreate={(name) => {
              const p = lib.createProject(name);
              lib.copyToProject(ids, p.id);
              toast(`已複製到新專案「${p.name}」`, { kind: 'success' });
              clear();
            }}
          />
          <ProjectMenu
            label="移動到…"
            projects={lib.projects}
            exclude={projectId}
            onPick={(pid) => {
              lib.moveToProject(ids, projectId, pid);
              toast(`已移動 ${ids.length} 篇到「${projectName(pid)}」`, { kind: 'success' });
              clear();
            }}
          />
          <button
            className="btn-secondary"
            onClick={() => {
              lib.updateReferences(ids, () => ({ status: 'cited' }));
              clear();
            }}
          >
            <CheckCheck size={15} /> 標為已引用
          </button>
          {projectId && (
            <button
              className="btn-secondary"
              onClick={() => {
                lib.removeFromProject(ids, projectId);
                toast(`已從此專案移除 ${ids.length} 篇（仍保留在總庫）`, {
                  action: { label: '復原', run: () => lib.copyToProject(ids, projectId) },
                });
                clear();
              }}
            >
              <FolderMinus size={15} /> 從專案移除
            </button>
          )}
          <button className="btn-danger" onClick={() => trashWithUndo(ids)}>
            <Trash2 size={15} /> 刪除
          </button>
          <button className="btn-ghost ml-auto" onClick={clear}>
            取消選取
          </button>
        </div>
      )}

      {/* ---------- 內容 ---------- */}
      {mode === 'matrix' ? (
        <MatrixTable project={project} refs={visible} onOpen={(id) => openRef(id, projectId)} />
      ) : (
        <div className="space-y-2.5">
          {visible.length > 0 && (
            <label className="flex items-center gap-2 px-1 text-xs text-muted">
              <input
                type="checkbox"
                className="h-3.5 w-3.5 accent-brand-600"
                checked={allSelected}
                onChange={() => setSelected(allSelected ? new Set() : new Set(visible.map((r) => r.id)))}
              />
              全選目前列表
            </label>
          )}
          {myPending.map((p) => (
            <SkeletonCard key={p.id} label={p.label} />
          ))}
          {visible.map((r) => (
            <ReferenceCard
              key={r.id}
              r={r}
              terms={search?.terms ?? []}
              snippet={search?.snippets.get(r.id)}
              selected={selected.has(r.id)}
              hasLocalPdf={lib.pdfIds.has(r.id)}
              projectNames={projectId ? undefined : r.projectIds.map(projectName).filter(Boolean)}
              onToggleSelect={() => toggle(r.id)}
              onOpen={() => openRef(r.id, projectId)}
              onStatus={(s) => lib.updateReference(r.id, { status: s })}
              onDelete={() => trashWithUndo([r.id])}
            />
          ))}
          {!visible.length && !myPending.length && (
            <EmptyState icon={<Search size={20} />} title={search ? '沒有符合的文獻' : '這裡還沒有文獻'}>
              {search ? (
                <>試試 <code>OR</code>／<code>或</code> 放寬條件，或移除 <code>-排除詞</code></>
              ) : (
                <>在上方貼上 DOI 或網址，或直接把 PDF 拖進視窗。</>
              )}
            </EmptyState>
          )}
        </div>
      )}

      {sourcesOpen && (
        <Suspense fallback={null}>
          <SourcesDialog refs={scoped} title={project?.name ?? '全部文獻'} onClose={() => setSourcesOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
