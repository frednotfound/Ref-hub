import { useMemo, useState } from 'react';
import { ClipboardCopy, FileText, Hash, Link2 } from 'lucide-react';
import { bibliography, sortForBibliography } from '../lib/apa';
import { copyRich, copyText } from '../lib/clipboard';
import { markdownList, titleUrlList, urlList } from '../lib/exporters';
import { authorsLine, cx } from '../lib/util';
import { useToast } from '../store/toast';
import type { Reference } from '../types';
import { Modal, StatusPill } from './ui';

type Mode = 'url' | 'apa' | 'md';

export default function SourcesDialog({ refs, title, onClose }: { refs: Reference[]; title: string; onClose: () => void }) {
  const toast = useToast();
  const initial = useMemo(() => new Set(refs.filter((r) => r.status === 'cited').map((r) => r.id)), [refs]);
  const [checked, setChecked] = useState<Set<string>>(initial);
  const [mode, setMode] = useState<Mode>('apa');
  const [urlStyle, setUrlStyle] = useState<'plain' | 'titled'>('titled');

  const ordered = useMemo(() => sortForBibliography(refs), [refs]);
  const chosen = useMemo(() => ordered.filter((r) => checked.has(r.id)), [ordered, checked]);

  const output = useMemo(() => {
    if (mode === 'apa') return bibliography(chosen);
    if (mode === 'md') {
      const text = markdownList(chosen);
      return { text, html: '' };
    }
    const text = urlStyle === 'plain' ? urlList(chosen) : titleUrlList(chosen);
    return { text, html: '' };
  }, [chosen, mode, urlStyle]);

  const copy = async () => {
    if (!chosen.length) return;
    if (mode === 'apa') await copyRich(output.html, output.text);
    else await copyText(output.text);
    toast(`已複製 ${chosen.length} 筆${mode === 'apa' ? '（含斜體與懸掛縮排）' : ''}`, { kind: 'success' });
  };

  const toggle = (id: string) =>
    setChecked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const tabs: Array<{ key: Mode; label: string; icon: typeof Link2 }> = [
    { key: 'apa', label: 'APA 第七版', icon: FileText },
    { key: 'url', label: '網址／報告', icon: Link2 },
    { key: 'md', label: 'Markdown', icon: Hash },
  ];

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={`產出資料來源 · ${title}`}
      footer={
        <>
          <span className="mr-auto text-xs text-muted">
            已選 {chosen.length}／{refs.length} 篇{mode === 'apa' && '：中文依筆畫在前、英文依 A–Z 在後'}
          </span>
          <button className="btn-ghost" onClick={onClose}>
            關閉
          </button>
          <button className="btn-primary" disabled={!chosen.length} onClick={() => void copy()}>
            <ClipboardCopy size={15} /> 一鍵複製
          </button>
        </>
      }
    >
      <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section className="min-w-0">
          <div className="mb-2 flex items-center gap-2 text-xs">
            <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setChecked(new Set(refs.map((r) => r.id)))}>
              全選
            </button>
            <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setChecked(new Set())}>
              全不選
            </button>
            <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setChecked(initial)}>
              只選「已引用」
            </button>
          </div>
          <ul className="max-h-[52dvh] space-y-1 overflow-y-auto pr-1">
            {ordered.map((r) => (
              <li key={r.id}>
                <label className={cx('flex cursor-pointer gap-2 rounded-lg p-2 text-sm hover:bg-stone-50', checked.has(r.id) && 'bg-brand-50/60')}>
                  <input type="checkbox" className="mt-0.5 accent-brand-600" checked={checked.has(r.id)} onChange={() => toggle(r.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 leading-snug">{r.title}</span>
                    <span className="block truncate text-xs text-muted">
                      {authorsLine(r.authors, r.language, 2)} {r.year && `· ${r.year}`}
                    </span>
                  </span>
                  <StatusPill status={r.status} />
                </label>
              </li>
            ))}
            {!refs.length && <li className="p-4 text-center text-sm text-muted">沒有文獻</li>}
          </ul>
        </section>

        <section className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-1 rounded-lg bg-stone-100 p-1">
            {tabs.map((t) => (
              <button
                key={t.key}
                className={cx('btn flex-1 px-2 py-1 text-xs', mode === t.key ? 'bg-surface shadow-sm' : 'text-stone-500')}
                onClick={() => setMode(t.key)}
              >
                <t.icon size={13} /> {t.label}
              </button>
            ))}
          </div>
          {mode === 'url' && (
            <div className="mb-2 flex gap-2 text-xs">
              <button className={cx('chip', urlStyle === 'titled' && 'chip-active')} onClick={() => setUrlStyle('titled')}>
                標題：網址
              </button>
              <button className={cx('chip', urlStyle === 'plain' && 'chip-active')} onClick={() => setUrlStyle('plain')}>
                純網址清單
              </button>
            </div>
          )}
          <div className="max-h-[52dvh] min-h-48 overflow-y-auto rounded-xl border border-line bg-stone-50 p-4">
            {!chosen.length ? (
              <p className="text-sm text-muted">請在左側勾選要輸出的文獻。</p>
            ) : mode === 'apa' ? (
              <div className="font-serif text-[15px] text-ink" dangerouslySetInnerHTML={{ __html: output.html }} />
            ) : (
              <pre className="font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">{output.text}</pre>
            )}
          </div>
          {mode === 'apa' && (
            <p className="mt-2 text-xs text-muted">
              複製時同時寫入 HTML 與純文字：貼到 Word／Google 文件會保留期刊斜體、兩倍行高與懸掛縮排。標題大小寫請依需要自行調整。
            </p>
          )}
        </section>
      </div>
    </Modal>
  );
}
