import { useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useAutosave } from '../hooks';
import { fetchDoi } from '../lib/crossref';
import { parseAuthorName } from '../lib/util';
import { useLibrary } from '../store/library';
import { useToast } from '../store/toast';
import type { Author, Reference } from '../types';
import { TYPE_LABEL } from './ReferenceCard';
import { Field } from './ui';

type MetaFields = Pick<
  Reference,
  | 'type'
  | 'language'
  | 'title'
  | 'authors'
  | 'year'
  | 'journal'
  | 'volume'
  | 'issue'
  | 'pages'
  | 'doi'
  | 'url'
  | 'accessDate'
  | 'siteName'
  | 'publisher'
  | 'publishedDate'
  | 'thesisType'
>;

function pick(r: Reference): MetaFields {
  return {
    type: r.type,
    language: r.language,
    title: r.title,
    authors: r.authors,
    year: r.year,
    journal: r.journal,
    volume: r.volume,
    issue: r.issue,
    pages: r.pages,
    doi: r.doi,
    url: r.url,
    accessDate: r.accessDate,
    siteName: r.siteName,
    publisher: r.publisher,
    publishedDate: r.publishedDate,
    thesisType: r.thesisType,
  };
}

/** 進階書目欄位抽屜（減法設計：平常收起來） */
export function MetaDrawer({ r, onClose }: { r: Reference; onClose: () => void }) {
  const { updateReference } = useLibrary();
  const toast = useToast();
  const external = useMemo(() => pick(r), [r]);
  const { value: m, change, saved, flush } = useAutosave<MetaFields>(external, (v) => updateReference(r.id, v), 500);
  const [busy, setBusy] = useState(false);
  const [bulk, setBulk] = useState('');

  const set = <K extends keyof MetaFields>(k: K, v: MetaFields[K]) => change({ ...m, [k]: v });
  const text = (k: keyof MetaFields) => (typeof m[k] === 'string' ? (m[k] as string) : '');
  const input = (k: keyof MetaFields, label: string, placeholder = '', className = '') => (
    <Field label={label} className={className}>
      <input className="input" value={text(k)} placeholder={placeholder} onChange={(e) => set(k, (e.target.value || undefined) as never)} />
    </Field>
  );
  const setAuthor = (i: number, patch: Partial<Author>) => set('authors', m.authors.map((a, j) => (j === i ? { ...a, ...patch } : a)));

  const refill = async () => {
    if (!m.doi) return;
    setBusy(true);
    try {
      const d = await fetchDoi(m.doi);
      change({ ...m, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined && v !== '')) } as MetaFields);
      toast('已從 DOI 更新書目資料', { kind: 'success' });
    } catch {
      toast('DOI 查詢失敗', { kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    flush();
    onClose();
  };

  // Esc 先關抽屜，不要連帶關閉閱讀分頁
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      flush();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [flush, onClose]);

  return (
    <>
      <div className="backdrop" onClick={close} />
      <aside className="drawer" aria-label="書目資料">
        <header className="flex items-center gap-2 border-b border-line px-4 py-3">
          <h2 className="flex-1 font-semibold">書目資料</h2>
          <span className="text-xs text-muted">{saved ? '已儲存' : '儲存中…'}</span>
          <button className="btn-icon" aria-label="關閉" onClick={close}>
            <X size={18} />
          </button>
        </header>
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="類型">
              <select className="input" value={m.type} onChange={(e) => set('type', e.target.value as Reference['type'])}>
                {(Object.keys(TYPE_LABEL) as Reference['type'][]).map((t) => (
                  <option key={t} value={t}>
                    {TYPE_LABEL[t]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="語言（決定 APA 格式）">
              <select className="input" value={m.language} onChange={(e) => set('language', e.target.value as Reference['language'])}>
                <option value="zh">中文</option>
                <option value="en">英文</option>
              </select>
            </Field>
          </div>
          <Field label="標題">
            <textarea className="input min-h-16" value={m.title} onChange={(e) => set('title', e.target.value)} />
          </Field>

          <div>
            <span className="label">作者（姓／名）</span>
            <div className="space-y-1.5">
              {m.authors.map((a, i) => (
                <div key={i} className="flex gap-1.5">
                  <input className="input" placeholder="姓 Family" value={a.family} onChange={(e) => setAuthor(i, { family: e.target.value })} />
                  <input className="input" placeholder="名 Given" value={a.given} onChange={(e) => setAuthor(i, { given: e.target.value })} />
                  <button className="btn-icon shrink-0" aria-label="移除作者" onClick={() => set('authors', m.authors.filter((_, j) => j !== i))}>
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              <div className="flex gap-1.5">
                <input
                  className="input"
                  placeholder="貼上作者（以 ; 或 、 分隔），Enter 加入"
                  value={bulk}
                  onChange={(e) => setBulk(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    const added = bulk.split(/[;；、\n]/).map((s) => parseAuthorName(s)).filter((a) => a.family || a.given);
                    if (added.length) set('authors', [...m.authors, ...added]);
                    setBulk('');
                  }}
                />
                <button className="btn-icon shrink-0" aria-label="新增作者" onClick={() => set('authors', [...m.authors, { family: '', given: '' }])}>
                  <Plus size={15} />
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            {input('year', '年份', '2024')}
            {m.type === 'website' && input('publishedDate', '發布日期', 'YYYY-MM-DD', 'col-span-2')}
          </div>

          {m.type === 'journal' && (
            <>
              {input('journal', '期刊名稱')}
              <div className="grid grid-cols-3 gap-3">
                {input('volume', '卷')}
                {input('issue', '期')}
                {input('pages', '頁碼', '12-34')}
              </div>
            </>
          )}
          {m.type === 'website' && input('siteName', '網站名稱')}
          {(m.type === 'book' || m.type === 'thesis') && input('publisher', m.type === 'thesis' ? '授予學校' : '出版社')}
          {m.type === 'thesis' && (
            <Field label="學位">
              <select className="input" value={m.thesisType ?? 'master'} onChange={(e) => set('thesisType', e.target.value as 'master' | 'doctoral')}>
                <option value="master">碩士論文</option>
                <option value="doctoral">博士論文</option>
              </select>
            </Field>
          )}

          <div className="flex items-end gap-2">
            {input('doi', 'DOI', '10.xxxx/xxxxx', 'flex-1')}
            <button className="btn-secondary mb-px" disabled={!m.doi || busy} onClick={() => void refill()} title="以 DOI 重新補齊">
              {busy ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            </button>
          </div>
          {input('url', '網址', 'https://')}
          {input('accessDate', '存取日期', 'YYYY-MM-DD')}
        </div>
      </aside>
    </>
  );
}
