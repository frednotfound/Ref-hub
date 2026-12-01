import { useRef, useState } from 'react';
import { CornerDownLeft, FileUp, Link, Plus, Type } from 'lucide-react';
import { useAdder } from '../store/adder';
import { extractDoi, isUrl } from '../lib/util';

function detect(s: string): { label: string; icon: typeof Link } | null {
  const v = s.trim();
  if (!v) return null;
  const doi = extractDoi(v);
  if (doi && (!isUrl(v) || /doi\.org\//i.test(v))) return { label: `DOI：${doi}`, icon: Link };
  if (/^pmc\d{4,}$/i.test(v) || /ncbi\.nlm\.nih\.gov/i.test(v)) return { label: 'PubMed／PMC：自動轉成 DOI 查詢完整書目', icon: Link };
  if (isUrl(v)) return { label: '網址：自動擷取網站資訊', icon: Link };
  return { label: '以此文字為標題建立', icon: Type };
}

/** 三合一智慧新增列：DOI／網址／PDF（另支援整個視窗拖放 PDF） */
export function SmartAddBar({ projectId }: { projectId: string | null }) {
  const { submitInput, addPdfFiles } = useAdder();
  const [value, setValue] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const hint = detect(value);

  const submit = () => {
    const v = value.trim();
    if (!v) return;
    setValue('');
    void submitInput(v, projectId);
  };

  return (
    <div className="card flex items-center gap-2 p-1.5 pl-3 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
      <Plus size={18} className="shrink-0 text-brand-600" />
      <div className="min-w-0 flex-1">
        <input
          className="input-bare py-1.5 text-sm"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="go"
          placeholder="貼上 DOI、網址或標題，按 Enter 新增；也可把 PDF 拖進視窗"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData.files);
            if (files.length) {
              e.preventDefault();
              void addPdfFiles(files, projectId);
            }
          }}
        />
        {hint && (
          <p className="flex items-center gap-1 truncate pb-0.5 text-xs text-brand-700">
            <hint.icon size={11} /> {hint.label}
          </p>
        )}
      </div>
      {value.trim() ? (
        <button className="btn-secondary shrink-0 text-accent" onClick={submit}>
          <CornerDownLeft size={15} /> 新增
        </button>
      ) : (
        <button className="btn-secondary shrink-0" onClick={() => fileRef.current?.click()}>
          <FileUp size={15} /> PDF
        </button>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          void addPdfFiles(files, projectId);
        }}
      />
    </div>
  );
}
