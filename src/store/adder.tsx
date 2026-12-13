import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { Copy, FolderPlus, Link2, Plus } from 'lucide-react';
import { Modal } from '../components/ui';
import { askConfirm } from '../components/ConfirmDialog';
import { clipToDraft } from '../lib/clip';
import { fetchAbstractByTitle, fetchDoi } from '../lib/crossref';
import {
  extractAbstractFromText,
  extractPdf,
  guessTitleFromHead,
  parseDigestMarker,
  plausibleTitle,
  readDigestMarker,
  type DigestMarker,
  type PdfExtraction,
} from '../lib/pdf';
import { authorsLine, detectLang, extractDoi, isUrl, parseAuthorName, uid } from '../lib/util';
import { fetchWebMeta } from '../lib/webmeta';
import type { ClipPayload, RefDraft, Reference } from '../types';
import { useLibrary } from './library';
import { useToast } from './toast';

export interface PendingItem {
  id: string;
  label: string;
  projectId: string | null;
}

type DupChoice = 'open' | 'link' | 'create' | 'cancel';

interface DupState {
  existing: Reference;
  draft: RefDraft;
  projectId: string | null;
  resolve: (c: DupChoice) => void;
}

export interface AdderApi {
  pending: PendingItem[];
  submitInput: (input: string, projectId: string | null) => Promise<void>;
  addPdfFiles: (files: File[], projectId: string | null) => Promise<void>;
  addFromClip: (clip: ClipPayload) => Promise<{ ref: Reference; projectId: string | null } | null>;
  /** 把檔案附加到指定文獻：paper-digest 摘要 → 附加為摘要；其他 PDF → 附加為原始 PDF */
  attachFileToReference: (refId: string, file: File) => Promise<void>;
}

const AdderContext = createContext<AdderApi | null>(null);

export function useAdder(): AdderApi {
  const ctx = useContext(AdderContext);
  if (!ctx) throw new Error('useAdder 必須在 AdderProvider 內使用');
  return ctx;
}

export const isPdfFile = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

export function AdderProvider({ children, onOpen }: { children: ReactNode; onOpen: (refId: string, projectId: string | null) => void }) {
  const lib = useLibrary();
  const libRef = useRef(lib);
  libRef.current = lib;
  const toast = useToast();
  const [pending, setPending] = useState<PendingItem[]>([]);
  const [dup, setDup] = useState<DupState | null>(null);

  const startPending = useCallback((label: string, projectId: string | null) => {
    const id = uid();
    setPending((p) => [...p, { id, label, projectId }]);
    return () => setPending((p) => p.filter((x) => x.id !== id));
  }, []);

  const askDuplicate = useCallback(
    (existing: Reference, draft: RefDraft, projectId: string | null) =>
      new Promise<DupChoice>((resolve) => setDup({ existing, draft, projectId, resolve })),
    [],
  );

  /** 去重守門員：回傳 null 代表可以新增；回傳 Reference 代表已改用既有文獻 */
  const guard = useCallback(
    async (draft: RefDraft, projectId: string | null): Promise<Reference | null | 'cancel'> => {
      const L = libRef.current;
      const existing = L.findDuplicate(draft);
      if (!existing) return null;
      const choice = await askDuplicate(existing, draft, projectId);
      if (choice === 'create') return null;
      if (choice === 'cancel') return 'cancel';
      if (existing.deletedAt) L.restore([existing.id]);
      if (choice === 'link') {
        if (projectId) L.copyToProject([existing.id], projectId);
        toast(projectId ? '已將既有文獻關聯至此專案' : '已保留既有文獻', { kind: 'success' });
      }
      if (choice === 'open') {
        if (projectId) L.copyToProject([existing.id], projectId);
        onOpen(existing.id, projectId);
      }
      return existing;
    },
    [askDuplicate, onOpen, toast],
  );

  const created = useCallback(
    (ref: Reference, projectId: string | null) => {
      toast(`已新增：${ref.title}`, {
        kind: 'success',
        action: { label: '開啟', run: () => onOpen(ref.id, projectId) },
      });
    },
    [onOpen, toast],
  );

  /** 建檔後若仍沒有摘要，背景以標題向 OpenAlex 補抓（標題完全相符才採用） */
  const backfillAbstract = useCallback((ref: Reference) => {
    if (ref.abstract) return;
    void fetchAbstractByTitle(ref.title).then((res) => {
      if (!res?.abstract) return;
      const cur = libRef.current.references.find((x) => x.id === ref.id);
      if (!cur || cur.abstract) return;
      void libRef.current.updateReference(ref.id, { abstract: res.abstract, doi: cur.doi ?? res.doi });
    });
  }, []);

  const submitInput = useCallback(
    async (input: string, projectId: string | null) => {
      let s = input.trim();
      if (!s) return;
      // 直接貼 PMCID（例如 PMC3546345）時，視為 PMC 文章網址
      if (/^pmc\d{4,}$/i.test(s)) s = `https://pmc.ncbi.nlm.nih.gov/articles/${s.toUpperCase()}/`;
      const L = libRef.current;
      const doi = extractDoi(s);
      const doiLike = doi && (!isUrl(s) || /doi\.org\//i.test(s));

      if (doiLike && doi) {
        const early = await guard({ doi }, projectId);
        if (early) return;
        const done = startPending(`查詢 DOI：${doi}`, projectId);
        let draft: RefDraft;
        try {
          draft = await fetchDoi(doi);
        } catch {
          done();
          toast('查不到這個 DOI（請確認是否正確，或稍後再試）', {
            kind: 'error',
            action: {
              label: '仍以 DOI 建立',
              run: () => {
                const ref = L.addReference({ doi, title: doi, type: 'journal' }, projectId);
                onOpen(ref.id, projectId);
              },
            },
          });
          return;
        }
        done();
        if (await guard({ title: draft.title }, projectId)) return;
        const ref = L.addReference(draft, projectId);
        created(ref, projectId);
        backfillAbstract(ref);
        return;
      }

      if (isUrl(s)) {
        const done = startPending(`擷取網頁資訊：${s}`, projectId);
        const { draft, complete } = await fetchWebMeta(s);
        done();
        if (await guard(draft, projectId)) return;
        const ref = L.addReference(draft, projectId);
        backfillAbstract(ref);
        if (complete) created(ref, projectId);
        else
          toast('此網站不允許跨站讀取，已先建立基本資料（可用瀏覽器小工具擷取完整資訊）', {
            action: { label: '編輯', run: () => onOpen(ref.id, projectId) },
          });
        return;
      }

      // 一般文字：視為標題，手動建立
      const draft: RefDraft = { title: s, type: 'journal', language: detectLang(s) };
      if (await guard(draft, projectId)) return;
      const ref = L.addReference(draft, projectId);
      backfillAbstract(ref);
      toast('已以此標題建立文獻，可再補齊書目資料', { action: { label: '編輯', run: () => onOpen(ref.id, projectId) } });
    },
    [backfillAbstract, created, guard, onOpen, startPending, toast],
  );

  /**
   * paper-digest 摘要 PDF：附加到原文獻（先比對 Subject 中的 DOI，再比對去掉「摘要｜」的標題），
   * 不當成新文獻、也不覆蓋原始 PDF。找不到原文獻時詢問是否以 DOI 書目資料建立。
   */
  const importDigest = useCallback(
    async (file: File, text: string | undefined, marker: DigestMarker, projectId: string | null) => {
      const L = libRef.current;
      const probe: RefDraft = { doi: marker.doi ?? undefined, title: marker.title || undefined };
      let target = L.findDuplicate(probe);

      if (!target) {
        const label = marker.title || file.name;
        const ok = await askConfirm({
          title: '找不到這份摘要的原文獻',
          message: `「${label}」${marker.doi ? `（DOI ${marker.doi}）` : ''}還不在文獻庫中。要${
            marker.doi ? '以 DOI 查詢書目資料' : '以這個標題'
          }建立文獻，並把摘要附加上去嗎？之後可再附加原文 PDF。`,
          confirmLabel: '建立文獻並附加摘要',
        });
        if (!ok) {
          toast(`已略過摘要「${file.name}」`);
          return;
        }
        let draft: RefDraft | null = null;
        if (marker.doi) {
          const done = startPending(`查詢 DOI：${marker.doi}`, projectId);
          try {
            draft = await fetchDoi(marker.doi);
          } catch {
            draft = null;
          } finally {
            done();
          }
        }
        if (!draft) {
          const title = marker.title || file.name.replace(/\.pdf$/i, '');
          draft = { type: 'journal', title, doi: marker.doi ?? undefined, language: detectLang(title) };
        }
        // DOI 查到的正式標題可能對得上庫中既有的文獻
        target = L.findDuplicate(draft);
        if (!target) {
          const ref = L.addReference(draft, projectId);
          await L.attachDigest(ref.id, file, { name: file.name, text, doi: marker.doi ?? undefined });
          toast(`已建立文獻並附加摘要：${ref.title}`, { kind: 'success', action: { label: '開啟', run: () => onOpen(ref.id, projectId) } });
          backfillAbstract(ref);
          return;
        }
      }

      const existing = target;
      if (existing.digest) {
        const ok = await askConfirm({
          title: '這篇文獻已經有摘要',
          message: `要以「${file.name}」取代「${existing.title}」目前的摘要嗎？（原文 PDF 不受影響）`,
          confirmLabel: '取代摘要',
        });
        if (!ok) return;
      }
      if (existing.deletedAt) L.restore([existing.id]);
      if (projectId) L.copyToProject([existing.id], projectId);
      await L.attachDigest(existing.id, file, { name: file.name, text, doi: marker.doi ?? undefined });
      toast(`已將摘要附加到「${existing.title}」`, { kind: 'success', action: { label: '開啟', run: () => onOpen(existing.id, projectId) } });
    },
    [backfillAbstract, onOpen, startPending, toast],
  );

  const addPdfFiles = useCallback(
    async (files: File[], projectId: string | null) => {
      let pdfs = files.filter(isPdfFile);
      if (!pdfs.length) {
        if (files.length) toast('只支援 PDF 檔案', { kind: 'error' });
        return;
      }
      // 原文與摘要一起拖入時，先處理原文，摘要才找得到可附加的文獻
      if (pdfs.length > 1) {
        const isDigest = await Promise.all(pdfs.map((f) => readDigestMarker(f).then(Boolean)));
        pdfs = [...pdfs.filter((_, i) => !isDigest[i]), ...pdfs.filter((_, i) => isDigest[i])];
      }
      for (const file of pdfs) {
        const L = libRef.current;
        const done = startPending(`解析 PDF：${file.name}`, projectId);
        let ex: PdfExtraction | null = null;
        try {
          ex = await extractPdf(file);
        } catch {
          toast(`無法讀取「${file.name}」的文字（可能已加密），仍會保存檔案`, { kind: 'error' });
        }
        const marker = ex ? parseDigestMarker(ex) : null;
        if (marker) {
          done();
          await importDigest(file, ex?.text, marker, projectId);
          continue;
        }
        const doi = ex ? extractDoi(ex.head) : null;
        let draft: RefDraft | null = null;
        if (doi) {
          try {
            draft = await fetchDoi(doi);
          } catch {
            draft = null;
          }
        }
        if (!draft) {
          const base = file.name.replace(/\.pdf$/i, '');
          const title = ex && plausibleTitle(ex.title) ? ex.title : ex ? guessTitleFromHead(ex.head) || base : base;
          draft = {
            type: 'journal',
            title,
            doi: doi ?? undefined,
            language: detectLang(title, ex?.head.slice(0, 600)),
            authors: ex?.author
              ? ex.author
                  .split(/;|、|\band\b|,(?=\s*[A-Z][a-z]+\s+[A-Z])/)
                  .map((a) => parseAuthorName(a))
                  .filter((a) => a.family)
              : [],
          };
        }
        // 線上來源都沒有摘要時，從 PDF 內文的「Abstract／摘要」段落擷取
        if (!draft.abstract && ex) draft.abstract = extractAbstractFromText(ex.text) ?? undefined;
        done();
        const text = ex?.text ?? '';
        const existing = await guard(draft, projectId);
        if (existing === 'cancel') continue;
        if (existing) {
          if (!L.pdfIds.has(existing.id)) {
            await L.attachPdf(existing.id, file, file.name, text);
            toast('已將 PDF 附加到既有文獻', { kind: 'success' });
          }
          if (!existing.abstract && draft.abstract) void L.updateReference(existing.id, { abstract: draft.abstract });
          continue;
        }
        const ref = L.addReference(draft, projectId);
        await L.attachPdf(ref.id, file, file.name, text);
        created(ref, projectId);
        backfillAbstract(ref);
      }
    },
    [backfillAbstract, created, guard, importDigest, startPending, toast],
  );

  const attachFileToReference = useCallback(
    async (refId: string, file: File) => {
      const L = libRef.current;
      try {
        const marker = await readDigestMarker(file);
        if (marker) {
          await L.attachDigest(refId, file, { name: file.name, doi: marker.doi ?? undefined });
          toast('這是 paper-digest 摘要，已附加為此文獻的摘要', { kind: 'success' });
          return;
        }
        await L.attachPdf(refId, file, file.name);
        toast('已附加 PDF', { kind: 'success' });
      } catch (err) {
        toast(`附加 PDF 失敗：${err instanceof Error ? err.message : String(err)}`, { kind: 'error' });
      }
    },
    [toast],
  );

  const addFromClip = useCallback(
    async (clip: ClipPayload) => {
      const L = libRef.current;
      const projectId = clip.project && L.projects.some((p) => p.id === clip.project) ? clip.project : null;
      let draft = clipToDraft(clip);
      if (draft.doi) {
        const done = startPending('補齊 DOI 書目資料', projectId);
        try {
          const d = await fetchDoi(draft.doi);
          draft = {
            ...d,
            url: draft.url ?? d.url,
            accessDate: draft.accessDate,
            snapshotText: draft.snapshotText,
            siteName: draft.siteName,
            abstract: d.abstract ?? draft.abstract,
          };
        } catch {
          /* 用網頁 meta 即可 */
        } finally {
          done();
        }
      }
      const existing = L.findDuplicate(draft);
      if (existing) {
        if (existing.deletedAt) L.restore([existing.id]);
        if (projectId) L.copyToProject([existing.id], projectId);
        if (!existing.snapshotText && draft.snapshotText) void L.updateReference(existing.id, { snapshotText: draft.snapshotText });
        if (!existing.abstract && draft.abstract) void L.updateReference(existing.id, { abstract: draft.abstract });
        toast('這篇文獻已在庫中，已關聯至指定專案', { kind: 'success' });
        return { ref: existing, projectId };
      }
      const ref = L.addReference(draft, projectId);
      backfillAbstract(ref);
      toast(`已從瀏覽器小工具存入：${ref.title}`, { kind: 'success' });
      return { ref, projectId };
    },
    [backfillAbstract, startPending, toast],
  );

  const api = useMemo<AdderApi>(
    () => ({ pending, submitInput, addPdfFiles, addFromClip, attachFileToReference }),
    [pending, submitInput, addPdfFiles, addFromClip, attachFileToReference],
  );

  const close = (c: DupChoice) => {
    dup?.resolve(c);
    setDup(null);
  };

  return (
    <AdderContext.Provider value={api}>
      {children}
      <Modal
        open={Boolean(dup)}
        onClose={() => close('cancel')}
        title="這篇文獻可能已經存在"
        size="sm"
        footer={
          <>
            <button className="btn-ghost" onClick={() => close('create')}>
              <Plus size={15} /> 仍要新增
            </button>
            <button className="btn-secondary" onClick={() => close('open')}>
              <Copy size={15} /> 開啟既有文獻
            </button>
            {dup?.projectId && !dup.existing.projectIds.includes(dup.projectId) ? (
              <button className="btn-primary" onClick={() => close('link')}>
                <FolderPlus size={15} /> 同步關聯至此專案
              </button>
            ) : (
              <button className="btn-primary" onClick={() => close('link')}>
                <Link2 size={15} /> 保留既有文獻
              </button>
            )}
          </>
        }
      >
        {dup && (
          <div className="space-y-3 text-sm">
            <p className="text-muted">
              {dup.draft.doi && dup.existing.doi ? '相同 DOI 的文獻' : '標題相同的文獻'}已在你的文獻庫
              {dup.existing.deletedAt ? '（目前在垃圾桶）' : ''}：
            </p>
            <div className="card bg-stone-50 p-3">
              <p className="font-medium">{dup.existing.title}</p>
              <p className="mt-1 text-xs text-muted">
                {[authorsLine(dup.existing.authors, dup.existing.language), dup.existing.year, dup.existing.journal].filter(Boolean).join(' · ')}
              </p>
              <p className="mt-1 text-xs text-muted">
                所在專案：
                {dup.existing.projectIds.length
                  ? dup.existing.projectIds.map((id) => lib.projects.find((p) => p.id === id)?.name ?? '—').join('、')
                  : '（未分類，僅在總庫）'}
              </p>
            </div>
          </div>
        )}
      </Modal>
    </AdderContext.Provider>
  );
}
