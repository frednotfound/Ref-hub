import { useState, type ReactNode } from 'react';
import { BookText, ClipboardCopy, ExternalLink, NotebookPen, Plus, Quote, Settings2, Table2, Trash2, X } from 'lucide-react';
import { useAutosave } from '../hooks';
import { citeNarrative, citeParenthetical, formatReference } from '../lib/apa';
import { copyRich, copyText } from '../lib/clipboard';
import { linkOf } from '../lib/exporters';
import { DEFAULT_MATRIX_FIELDS } from '../lib/settings';
import { authorsLine, nowIso, uid } from '../lib/util';
import { useLibrary } from '../store/library';
import { useToast } from '../store/toast';
import type { Quote as QuoteT, Reference } from '../types';
import { MetaDrawer } from './MetaDrawer';
import { TYPE_LABEL } from './ReferenceCard';
import { StatusSegment } from './ui';

function AutoText({
  value,
  onSave,
  placeholder,
  className,
  rows = 2,
}: {
  value: string;
  onSave: (v: string) => void;
  placeholder?: string;
  className?: string;
  rows?: number;
}) {
  const { value: v, change, flush } = useAutosave(value, onSave, 500);
  return (
    <textarea
      className={className ?? 'input'}
      rows={rows}
      value={v}
      placeholder={placeholder}
      onChange={(e) => change(e.target.value)}
      onBlur={flush}
    />
  );
}

function TagEditor({ tags, onChange }: { tags: string[]; onChange: (t: string[]) => void }) {
  const [v, setV] = useState('');
  const add = () => {
    const parts = v
      .split(/[,，#\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length) onChange([...new Set([...tags, ...parts])]);
    setV('');
  };
  return (
    <div className="flex flex-wrap items-center gap-1">
      {tags.map((t) => (
        <span key={t} className="tag">
          #{t}
          <button aria-label={`移除標籤 ${t}`} className="opacity-50 hover:opacity-100" onClick={() => onChange(tags.filter((x) => x !== t))}>
            <X size={10} />
          </button>
        </span>
      ))}
      <input
        className="input-bare w-24 text-xs"
        placeholder="＋標籤"
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={add}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ',') && !e.nativeEvent.isComposing) {
            e.preventDefault();
            add();
          }
        }}
      />
    </div>
  );
}

function Section({ icon, title, extra, children }: { icon: ReactNode; title: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-4 last:border-b-0">
      <div className="mb-2.5 flex items-center gap-2">
        <h3 className="section-title">
          {icon}
          {title}
        </h3>
        <span className="ml-auto">{extra}</span>
      </div>
      {children}
    </section>
  );
}

interface Props {
  r: Reference;
  projectId: string | null;
  onJump: (page: number) => void;
  readOnly?: boolean;
}

/** 右欄：引用句、自由筆記、比較矩陣 */
export function SidePanel({ r, projectId, onJump, readOnly }: Props) {
  const lib = useLibrary();
  const toast = useToast();
  const [drawer, setDrawer] = useState(false);
  const update = (patch: Partial<Reference>) => lib.updateReference(r.id, patch);

  const fields = (() => {
    const fromProject = projectId ? lib.projects.find((p) => p.id === projectId)?.matrixFields : undefined;
    if (fromProject) return fromProject;
    const union = new Set<string>();
    r.projectIds.forEach((id) => lib.projects.find((p) => p.id === id)?.matrixFields?.forEach((f) => union.add(f)));
    const list = union.size ? [...union] : DEFAULT_MATRIX_FIELDS;
    Object.keys(r.matrix).forEach((k) => {
      if (!list.includes(k) && r.matrix[k]) list.push(k);
    });
    return list;
  })();

  // 以最新資料為基礎做局部更新，避免多個自動儲存欄位互相覆蓋
  const setQuote = (id: string, patch: Partial<QuoteT>) =>
    lib.updateReferences([r.id], (cur) => ({ quotes: cur.quotes.map((q) => (q.id === id ? { ...q, ...patch } : q)) }));
  const link = linkOf(r);

  const copy = async (text: string) => {
    await copyText(text);
    toast(`已複製：${text}`, { kind: 'success' });
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-surface">
      {/* 書目摘要 */}
      <div className="border-b border-line px-4 py-4">
        <p className="mb-1 text-[11px] text-muted">
          {TYPE_LABEL[r.type]} · {r.language === 'zh' ? '中文' : '英文'}
        </p>
        <h2 className="font-semibold leading-snug">{r.title}</h2>
        <p className="mt-1 text-sm text-stone-600">
          {authorsLine(r.authors, r.language, 6) || '（無作者）'}
          {r.year && ` · ${r.year}`}
        </p>
        {(r.journal || r.siteName) && (
          <p className="text-sm text-muted italic">
            {r.journal || r.siteName}
            {r.volume && `, ${r.volume}`}
            {r.issue && `(${r.issue})`}
            {r.pages && `, ${r.pages}`}
          </p>
        )}
        {!readOnly && (
          <>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <StatusSegment value={r.status} onChange={(s) => update({ status: s })} />
              <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setDrawer(true)}>
                <Settings2 size={13} /> 書目資料
              </button>
            </div>
            <div className="mt-2">
              <TagEditor tags={r.tags} onChange={(tags) => update({ tags })} />
            </div>
          </>
        )}
        <div className="mt-3 flex flex-wrap gap-1.5">
          <button className="btn-secondary px-2 py-1 text-xs" onClick={() => void copy(citeParenthetical(r))}>
            {citeParenthetical(r)}
          </button>
          <button className="btn-secondary px-2 py-1 text-xs" onClick={() => void copy(citeNarrative(r))}>
            {citeNarrative(r)}
          </button>
          <button
            className="btn-secondary px-2 py-1 text-xs"
            onClick={() => {
              const f = formatReference(r);
              void copyRich(`<p style="margin-left:0.5in;text-indent:-0.5in">${f.html}</p>`, f.text).then(() =>
                toast('已複製 APA 參考文獻', { kind: 'success' }),
              );
            }}
          >
            <ClipboardCopy size={12} /> APA
          </button>
          {link && (
            <a className="btn-secondary px-2 py-1 text-xs" href={link} target="_blank" rel="noreferrer">
              <ExternalLink size={12} /> 原文
            </a>
          )}
        </div>
      </div>

      {/* 引用句 */}
      <Section
        icon={<Quote size={13} />}
        title={`重點引用句 ${r.quotes.length || ''}`}
        extra={
          !readOnly && (
            <button
              className="btn-ghost px-2 py-0.5 text-xs"
              onClick={() => lib.updateReferences([r.id], (cur) => ({ quotes: [...cur.quotes, { id: uid(), text: '', createdAt: nowIso() }] }))}
            >
              <Plus size={13} /> 手動新增
            </button>
          )
        }
      >
        {!r.quotes.length && <p className="text-xs text-muted">在左側 PDF／快照反白文字，點「存為引用句」即可收錄。</p>}
        <ul className="space-y-2.5">
          {r.quotes.map((q) => (
            <li key={q.id} className="group rounded-lg border-l-4 border-brand-200 bg-stone-50 py-2 pr-2 pl-3">
              {readOnly ? (
                <p className="text-sm leading-relaxed whitespace-pre-wrap">{q.text}</p>
              ) : (
                <AutoText
                  value={q.text}
                  onSave={(text) => setQuote(q.id, { text })}
                  placeholder="引用內容"
                  className="input-bare resize-none text-sm leading-relaxed"
                  rows={Math.min(8, Math.max(2, Math.ceil(q.text.length / 38)))}
                />
              )}
              <div className="mt-1 flex items-center gap-2 text-xs text-muted">
                {q.page ? (
                  <button className="rounded bg-white px-1.5 py-0.5 hover:text-brand-700" onClick={() => onJump(q.page ?? 1)}>
                    p.{q.page}
                  </button>
                ) : null}
                <button className="hover:text-brand-700" onClick={() => void copy(`「${q.text}」${citeParenthetical(r)}`)}>
                  複製
                </button>
                {!readOnly && (
                  <button
                    className="ml-auto opacity-0 transition group-hover:opacity-100 hover:text-red-600"
                    aria-label="刪除引用句"
                    onClick={() => lib.updateReferences([r.id], (cur) => ({ quotes: cur.quotes.filter((x) => x.id !== q.id) }))}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
              {readOnly ? (
                q.note && <p className="mt-1 text-xs text-stone-600">💬 {q.note}</p>
              ) : (
                <AutoText
                  value={q.note ?? ''}
                  onSave={(note) => setQuote(q.id, { note: note || undefined })}
                  placeholder="＋ 我的評註"
                  className="input-bare mt-1 resize-none text-xs text-stone-600"
                  rows={1}
                />
              )}
            </li>
          ))}
        </ul>
      </Section>

      {/* 自由筆記 */}
      <Section icon={<NotebookPen size={13} />} title="筆記">
        {readOnly ? (
          r.notes ? (
            <p className="text-sm leading-relaxed whitespace-pre-wrap">{r.notes}</p>
          ) : (
            <p className="text-xs text-muted">（尚無筆記）</p>
          )
        ) : (
          <AutoText
            value={r.notes}
            onSave={(notes) => update({ notes })}
            placeholder="自由筆記，會自動儲存…"
            className="input min-h-40 text-sm leading-relaxed"
            rows={8}
          />
        )}
      </Section>

      {/* 比較矩陣 */}
      <Section icon={<Table2 size={13} />} title="文獻比較矩陣">
        <div className="space-y-2">
          {fields.map((f) => (
            <label key={f} className="block">
              <span className="label">{f}</span>
              {readOnly ? (
                <p className="text-sm whitespace-pre-wrap">{r.matrix[f] || '—'}</p>
              ) : (
                <AutoText
                  value={r.matrix[f] ?? ''}
                  onSave={(v) => lib.updateReferences([r.id], (cur) => ({ matrix: { ...cur.matrix, [f]: v } }))}
                  rows={1}
                />
              )}
            </label>
          ))}
        </div>
        {!readOnly && <p className="mt-2 text-[11px] text-muted">欄位可在專案的「比較矩陣」檢視中自訂。</p>}
      </Section>

      {r.snapshotText && !readOnly && (
        <Section icon={<BookText size={13} />} title="網頁快照">
          <p className="text-xs text-muted">已保存 {r.snapshotText.length.toLocaleString()} 字的純文字快照，可全文搜尋。</p>
        </Section>
      )}

      {drawer && <MetaDrawer r={r} onClose={() => setDrawer(false)} />}
    </div>
  );
}
