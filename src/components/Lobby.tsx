import { useMemo, useState } from 'react';
import { BookOpen, FolderOpen, Library, Plus, Trash2 } from 'lucide-react';
import { useLibrary } from '../store/library';
import { relativeTime } from '../lib/util';
import type { Project, Reference, View } from '../types';

interface Stats {
  total: number;
  read: number;
  cited: number;
  last: string;
}

function statsFor(refs: Reference[], since: string): Stats {
  let read = 0;
  let cited = 0;
  let last = since;
  for (const r of refs) {
    if (r.status !== 'unread') read++;
    if (r.status === 'cited') cited++;
    if (r.updatedAt > last) last = r.updatedAt;
  }
  return { total: refs.length, read, cited, last };
}

function Progress({ s }: { s: Stats }) {
  const pct = (n: number) => (s.total ? (n / s.total) * 100 : 0);
  return (
    <div>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-stone-100">
        <div className="bg-emerald-500" style={{ width: `${pct(s.cited)}%` }} />
        <div className="bg-amber-400" style={{ width: `${pct(s.read - s.cited)}%` }} />
      </div>
      <div className="mt-2 flex gap-3 text-xs text-muted">
        <span>
          已讀 {s.read}/{s.total}
        </span>
        <span>已引用 {s.cited}</span>
      </div>
    </div>
  );
}

export function Lobby({ navigate }: { navigate: (v: View) => void }) {
  const { projects, active, references, ready, createProject } = useLibrary();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');

  const byProject = useMemo(() => {
    const map = new Map<string, Reference[]>();
    for (const r of active) for (const pid of r.projectIds) map.set(pid, [...(map.get(pid) ?? []), r]);
    return map;
  }, [active]);

  const sorted = useMemo(() => {
    const withStats = projects.map((p) => ({ p, s: statsFor(byProject.get(p.id) ?? [], p.updatedAt) }));
    return withStats.sort((a, b) => b.s.last.localeCompare(a.s.last));
  }, [projects, byProject]);

  const trashCount = references.length - active.length;
  const allStats = useMemo(() => statsFor(active, ''), [active]);

  const submit = () => {
    if (!name.trim()) return;
    const p: Project = createProject(name, desc);
    setName('');
    setDesc('');
    setCreating(false);
    navigate({ kind: 'project', id: p.id });
  };

  if (!ready) {
    return (
      <div className="mx-auto grid max-w-6xl gap-4 p-6 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="card h-36 p-5">
            <div className="skeleton mb-3 h-5 w-1/2" />
            <div className="skeleton mb-6 h-3 w-3/4" />
            <div className="skeleton h-2 w-full" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <div className="mb-5 flex items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">專案庫</h1>
          <p className="text-sm text-muted">
            共 {projects.length} 個專案、{active.length} 篇文獻
          </p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <button className="card-hover flex flex-col p-5 text-left" onClick={() => navigate({ kind: 'all' })}>
          <div className="mb-3 flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
              <Library size={17} />
            </span>
            <span className="font-semibold">全部文獻總庫</span>
          </div>
          <p className="mb-4 flex-1 text-sm text-muted">所有專案共用的文獻池，PDF 只存一份</p>
          <Progress s={allStats} />
        </button>

        {sorted.map(({ p, s }) => (
          <button key={p.id} className="card-hover flex flex-col p-5 text-left" onClick={() => navigate({ kind: 'project', id: p.id })}>
            <div className="mb-1 flex items-center gap-2">
              <FolderOpen size={17} className="shrink-0 text-brand-600" />
              <span className="truncate font-semibold">{p.name}</span>
              <span className="ml-auto shrink-0 text-xs text-muted">{s.total} 篇</span>
            </div>
            <p className="mb-4 line-clamp-2 min-h-[2.5rem] flex-1 text-sm text-muted">{p.description || '—'}</p>
            <Progress s={s} />
            <p className="mt-2 text-[11px] text-stone-400">更新於 {relativeTime(s.last)}</p>
          </button>
        ))}

        {creating ? (
          <form
            className="card flex flex-col gap-2 border-brand-200 p-5"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <input autoFocus className="input" placeholder="專案名稱（例：碩論第二章）" value={name} onChange={(e) => setName(e.target.value)} />
            <input className="input" placeholder="簡短描述（選填）" value={desc} onChange={(e) => setDesc(e.target.value)} />
            <div className="mt-1 flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setCreating(false)}>
                取消
              </button>
              <button className="btn-primary" disabled={!name.trim()}>
                建立
              </button>
            </div>
          </form>
        ) : (
          <button
            className="flex min-h-36 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line p-5 text-stone-500 transition hover:border-brand-500 hover:text-brand-600"
            onClick={() => setCreating(true)}
          >
            <Plus size={22} />
            <span className="text-sm font-medium">新增專案</span>
          </button>
        )}

        <button
          className="flex items-center gap-3 rounded-xl border border-dashed border-line p-5 text-left text-stone-500 transition hover:bg-stone-100"
          onClick={() => navigate({ kind: 'trash' })}
        >
          <Trash2 size={18} />
          <span className="flex-1 text-sm font-medium">垃圾桶</span>
          <span className="text-xs">{trashCount} 篇</span>
        </button>
      </div>

      {active.length === 0 && (
        <div className="mt-10 rounded-2xl border border-line bg-surface p-6 text-sm text-muted">
          <p className="mb-2 flex items-center gap-2 font-medium text-ink">
            <BookOpen size={16} /> 快速開始
          </p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>建立一個專案，或直接進入「全部文獻總庫」。</li>
            <li>在輸入框貼上 DOI 或網址，或把 PDF 拖進視窗任何位置。</li>
            <li>勾選「已引用」的文獻，按「產出資料來源」一鍵複製 APA 7 參考文獻。</li>
          </ol>
        </div>
      )}
    </div>
  );
}
