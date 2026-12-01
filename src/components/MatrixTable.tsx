import { useState } from 'react';
import { ClipboardCopy, Plus, X } from 'lucide-react';
import { citeNarrative } from '../lib/apa';
import { copyRich } from '../lib/clipboard';
import { DEFAULT_MATRIX_FIELDS } from '../lib/settings';
import { useLibrary } from '../store/library';
import { useToast } from '../store/toast';
import type { Project, Reference } from '../types';

function Cell({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  const [focus, setFocus] = useState(false);
  const shown = focus ? v : value;
  return (
    <textarea
      className="block min-h-[2.5rem] w-full resize-y bg-transparent px-2 py-1.5 text-sm outline-none focus:bg-brand-50/50"
      rows={2}
      value={shown}
      onFocus={() => {
        setV(value);
        setFocus(true);
      }}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        setFocus(false);
        if (v !== value) onSave(v);
      }}
    />
  );
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 文獻比較矩陣：橫向比較多篇文獻（欄位可自訂，存在專案設定中） */
export function MatrixTable({ project, refs, onOpen }: { project: Project | null; refs: Reference[]; onOpen: (id: string) => void }) {
  const { updateProject, updateReferences } = useLibrary();
  const toast = useToast();
  const fields = project?.matrixFields ?? DEFAULT_MATRIX_FIELDS;
  const [newField, setNewField] = useState('');

  const setFields = (next: string[]) => {
    if (project) updateProject(project.id, { matrixFields: next });
  };

  const copyTable = async () => {
    const header = ['文獻', ...fields];
    const rows = refs.map((r) => [citeNarrative(r) + ' ' + r.title, ...fields.map((f) => r.matrix[f] ?? '')]);
    const tsv = [header, ...rows].map((row) => row.map((c) => c.replace(/\t|\n/g, ' ')).join('\t')).join('\n');
    const html = `<table border="1" style="border-collapse:collapse"><tr>${header.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows
      .map((row) => `<tr>${row.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
      .join('')}</table>`;
    await copyRich(html, tsv);
    toast('已複製比較矩陣，可直接貼到 Excel／Word', { kind: 'success' });
  };

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <span className="text-sm font-medium">文獻比較矩陣</span>
        {project ? (
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              const f = newField.trim();
              if (!f || fields.includes(f)) return;
              setFields([...fields, f]);
              setNewField('');
            }}
          >
            <input className="input w-36 py-1 text-xs" placeholder="新增欄位" value={newField} onChange={(e) => setNewField(e.target.value)} />
            <button className="btn-icon" aria-label="新增欄位">
              <Plus size={15} />
            </button>
          </form>
        ) : (
          <span className="text-xs text-muted">（進入專案後可自訂欄位）</span>
        )}
        <button className="btn-ghost ml-auto text-xs" onClick={() => void copyTable()}>
          <ClipboardCopy size={14} /> 複製為表格
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-left">
          <thead className="bg-stone-50 text-xs text-muted">
            <tr>
              <th className="sticky left-0 z-10 w-64 border-b border-line bg-stone-50 px-3 py-2 font-medium">文獻</th>
              {fields.map((f, i) => (
                <th key={f} className="group border-b border-l border-line px-2 py-2 font-medium">
                  <span className="flex items-center gap-1">
                    {f}
                    {project && (
                      <span className="ml-auto flex opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100">
                        <button
                          className="rounded px-1 hover:bg-stone-200"
                          title="往左移"
                          disabled={i === 0}
                          onClick={() => {
                            const n = [...fields];
                            [n[i - 1], n[i]] = [n[i], n[i - 1]];
                            setFields(n);
                          }}
                        >
                          ‹
                        </button>
                        <button
                          className="rounded px-1 hover:bg-stone-200 hover:text-red-600"
                          title="刪除欄位（各文獻已填的內容會保留）"
                          onClick={() => setFields(fields.filter((x) => x !== f))}
                        >
                          <X size={12} />
                        </button>
                      </span>
                    )}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {refs.map((r) => (
              <tr key={r.id} className="align-top">
                <td className="sticky left-0 z-10 border-b border-line bg-surface px-3 py-2">
                  <button className="text-left text-sm font-medium leading-snug hover:text-brand-700" onClick={() => onOpen(r.id)}>
                    {r.title}
                  </button>
                  <p className="mt-0.5 text-xs text-muted">{citeNarrative(r)}</p>
                </td>
                {fields.map((f) => (
                  <td key={f} className="border-b border-l border-line p-0">
                    <Cell value={r.matrix[f] ?? ''} onSave={(v) => updateReferences([r.id], (cur) => ({ matrix: { ...cur.matrix, [f]: v } }))} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!refs.length && <p className="p-6 text-center text-sm text-muted">沒有文獻。切回清單檢視，在上方貼上 DOI 或網址即可加入。</p>}
      </div>
    </div>
  );
}
