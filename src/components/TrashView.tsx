import { RotateCcw, Trash2 } from 'lucide-react';
import { authorsLine, relativeTime } from '../lib/util';
import { useLibrary } from '../store/library';
import { useToast } from '../store/toast';
import type { View } from '../types';
import { EmptyState } from './ui';
import { askConfirm } from './ConfirmDialog';

/** Zotero 式垃圾桶：先標記 deletedAt，永久刪除時才清掉 PDF */
export function TrashView({ navigate }: { navigate: (v: View) => void }) {
  const lib = useLibrary();
  const toast = useToast();
  const trashed = lib.references.filter((r) => r.deletedAt).sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? ''));

  const purge = async (ids: string[]) => {
    const ok = await askConfirm({
      title: `永久刪除 ${ids.length} 篇文獻？`,
      message: '這會同時清除 PDF、引用句與筆記，且無法復原。',
      confirmLabel: '永久刪除',
      danger: true,
    });
    if (!ok) return;
    void lib.purge(ids).then(
      () => toast(`已永久刪除 ${ids.length} 篇`, { kind: 'success' }),
      (err) => toast(`永久刪除失敗：${err instanceof Error ? err.message : String(err)}`, { kind: 'error' }),
    );
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-5 sm:px-6">
      <div className="mb-4 flex items-center gap-3">
        <div className="flex-1">
          <h1 className="text-xl font-semibold">垃圾桶</h1>
          <p className="text-sm text-muted">刪除的文獻會先放在這裡，可隨時還原</p>
        </div>
        {trashed.length > 0 && (
          <>
            <button className="btn-secondary" onClick={() => lib.restore(trashed.map((r) => r.id))}>
              <RotateCcw size={15} /> 全部還原
            </button>
            <button className="btn-danger" onClick={() => void purge(trashed.map((r) => r.id))}>
              <Trash2 size={15} /> 清空垃圾桶
            </button>
          </>
        )}
      </div>
      {!trashed.length ? (
        <EmptyState icon={<Trash2 size={20} />} title="垃圾桶是空的">
          <button className="btn-secondary mt-3" onClick={() => navigate({ kind: 'lobby' })}>
            回到專案庫
          </button>
        </EmptyState>
      ) : (
        <ul className="space-y-2">
          {trashed.map((r) => (
            <li key={r.id} className="card flex items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{r.title}</p>
                <p className="truncate text-xs text-muted">
                  {[authorsLine(r.authors, r.language), r.year].filter(Boolean).join(' · ')} · 刪除於 {relativeTime(r.deletedAt ?? r.updatedAt)}
                  {lib.pdfIds.has(r.id) && ' · 含 PDF'}
                </p>
              </div>
              <button className="btn-secondary" onClick={() => lib.restore([r.id])}>
                <RotateCcw size={14} /> 還原
              </button>
              <button className="btn-danger" onClick={() => void purge([r.id])}>
                永久刪除
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
