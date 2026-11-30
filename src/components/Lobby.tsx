import { useMemo, useState, type ReactNode } from 'react';
import { BookOpen, FolderOpen, Library, Plus } from 'lucide-react';
import { useLibrary } from '../store/library';
import { cx, relativeTime } from '../lib/util';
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

/** 卡片標題列：圖示＋名稱＋篇數（總庫卡與專案卡共用，確保兩者對齊） */
function CardHead({ icon, name, total, accent }: { icon: ReactNode; name: string; total: number; accent?: boolean }) {
  return (
    <div className="mb-2 flex items-center gap-2.5">
      <span className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-md', accent ? 'bg-brand-50 text-brand-600' : 'bg-stone-100 text-stone-600')}>
        {icon}
      </span>
      <span className="min-w-0 truncate font-semibold">{name}</span>
      <span className="ml-auto shrink-0 text-xs text-muted tabular-nums">{total} 篇</span>
    </div>
  );
}

function Progress({ s }: { s: Stats }) {
  const pct = (n: number) => (s.total ? (n / s.total) * 100 : 0);
  return (
    <div>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-stone-100">
        <div className="bg-emerald-500" style={{ width: `${pct(s.cited)}%` }} />
        <div className="bg-stone-400" style={{ width: `${pct(s.read - s.cited)}%` }} />
      </div>
      {/* 圖例：小圓點顏色對應上方色條 */}
      <div className="mt-2 flex gap-3 text-xs text-muted tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-stone-400" aria-hidden />
          已讀 {s.read}/{s.total}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
          已引用 {s.cited}
        </span>
      </div>
    </div>
  );
}

export function Lobby({ navigate }: { navigate: (v: View) => void }) {
  const { projects, active, ready, createProject } = useLibrary();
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
          <div key={i} className="card h-44 p-5">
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
          <p className="mt-0.5 text-sm text-muted tabular-nums">
            共 {projects.length} 個專案、{active.length} 篇文獻
          </p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <button className="card-hover flex flex-col p-5 text-left" onClick={() => navigate({ kind: 'all' })}>
          <CardHead icon={<Library size={16} />} name="全部文獻總庫" total={allStats.total} accent />
          <p className="mb-4 line-clamp-2 min-h-10 flex-1 text-sm text-muted">所有專案共用的文獻池，PDF 只存一份</p>
          <Progress s={allStats} />
          <p className="mt-2 text-xs text-muted">{allStats.last ? `更新於 ${relativeTime(allStats.last)}` : '\u00a0'}</p>
        </button>

        {sorted.map(({ p, s }) => (
          <button key={p.id} className="card-hover flex flex-col p-5 text-left" onClick={() => navigate({ kind: 'project', id: p.id })}>
            <CardHead icon={<FolderOpen size={16} />} name={p.name} total={s.total} />
            {/* 沒有描述時留白（不再顯示孤零零的「—」），高度仍與其他卡片對齊 */}
            <p className="mb-4 line-clamp-2 min-h-10 flex-1 text-sm text-muted">{p.description}</p>
            <Progress s={s} />
            <p className="mt-2 text-xs text-muted">更新於 {relativeTime(s.last)}</p>
          </button>
        ))}

        {creating ? (
          <form
            className="card flex flex-col gap-2 border-accent/40 p-5"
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
            className="press flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-stone-300 p-5 text-muted hover:border-accent hover:bg-surface hover:text-accent"
            onClick={() => setCreating(true)}
          >
            <Plus size={22} />
            <span className="text-sm font-medium">新增專案</span>
          </button>
        )}

      </div>

      {active.length === 0 && (
        <div className="card mt-8 p-5 text-sm leading-6 text-muted">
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
