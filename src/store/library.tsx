import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as db from '../lib/db';
import { mergeLibraries, toLibraryFile, type MergedLibrary } from '../lib/merge';
import { extractPdf } from '../lib/pdf';
import { createThumbnail, invalidateThumbnail } from '../lib/thumbnail';
import { deleteAttachmentFile, getValidToken } from '../lib/drive';
import { autoColor, cleanTag } from '../lib/tags';
import { settings } from '../lib/settings';
import { detectLang, normalizeDoi, normalizeTitle, nowIso, uid } from '../lib/util';
import type { DigestInfo, DigestRecord, LibraryFile, PdfRecord, Project, RefDraft, Reference, TagColor, TagColorMap, Tombstone } from '../types';
import { useToast } from './toast';

export interface LibraryApi {
  ready: boolean;
  projects: Project[];
  /** 全部文獻（含垃圾桶） */
  references: Reference[];
  /** 未刪除的文獻 */
  active: Reference[];
  /** 本機實際存有 PDF 的文獻 id */
  pdfIds: Set<string>;
  /** PDF 被替換時遞增，用來觸發閱讀器重新載入 */
  pdfVersions: Record<string, number>;
  pdfTexts: Map<string, string>;
  /** 本機實際存有摘要 PDF（paper-digest）的文獻 id */
  digestIds: Set<string>;
  /** 摘要 PDF 被替換時遞增 */
  digestVersions: Record<string, number>;
  /** 摘要全文（供搜尋） */
  digestTexts: Map<string, string>;
  textsVersion: number;
  ensureTexts: () => void;

  /** 所有標籤（依使用次數排序）與顏色 */
  allTags: Array<{ name: string; count: number }>;
  tagColorOf: (name: string) => TagColor;
  setTagColor: (name: string, color: TagColor) => void;

  createProject: (name: string, description?: string) => Project;
  updateProject: (id: string, patch: Partial<Omit<Project, 'id' | 'createdAt'>>) => void;
  deleteProject: (id: string) => void;

  addReference: (draft: RefDraft, projectId: string | null) => Reference;
  /** 立即更新畫面（樂觀 UI）；回傳的 Promise 在寫入 IndexedDB 後完成（true = 成功，失敗時已顯示提示，不會 reject） */
  updateReference: (id: string, patch: Partial<Omit<Reference, 'id' | 'createdAt'>>) => Promise<boolean>;
  updateReferences: (ids: string[], fn: (r: Reference) => Partial<Reference> | null) => Promise<boolean>;
  copyToProject: (ids: string[], projectId: string) => void;
  moveToProject: (ids: string[], fromId: string | null, toId: string) => void;
  removeFromProject: (ids: string[], projectId: string) => void;
  trash: (ids: string[]) => void;
  restore: (ids: string[]) => void;
  purge: (ids: string[]) => Promise<void>;

  /** opts.stamp：PDF 的版本時間（從雲端下載時沿用雲端版本，避免又被當成新版本上傳） */
  attachPdf: (refId: string, blob: Blob, name?: string, text?: string, opts?: { stamp?: string }) => Promise<void>;
  removePdf: (refId: string) => Promise<void>;
  getPdf: (refId: string) => Promise<PdfRecord | undefined>;

  /** 附加（或取代）paper-digest 摘要 PDF；不影響原始 PDF */
  attachDigest: (refId: string, blob: Blob, opts?: { name?: string; text?: string; doi?: string; stamp?: string }) => Promise<void>;
  /** 移除摘要（本機與雲端副本都刪除） */
  removeDigest: (refId: string) => Promise<void>;
  getDigest: (refId: string) => Promise<DigestRecord | undefined>;

  findDuplicate: (draft: RefDraft) => Reference | null;
  exportFile: () => LibraryFile;
  importLibrary: (file: LibraryFile, mode: 'merge' | 'overwrite') => Promise<void>;
  /** 雲端同步合併結果寫回本機（不觸發再次同步） */
  applyMerged: (m: MergedLibrary) => Promise<void>;
  subscribe: (fn: () => void) => () => void;
}

const LibraryContext = createContext<LibraryApi | null>(null);

export function useLibrary(): LibraryApi {
  const ctx = useContext(LibraryContext);
  if (!ctx) throw new Error('useLibrary 必須在 LibraryProvider 內使用');
  return ctx;
}

function blankReference(draft: RefDraft, projectId: string | null): Reference {
  const now = nowIso();
  const title = draft.title?.trim() || '（未命名文獻）';
  return {
    id: uid(),
    projectIds: projectId ? [projectId] : [],
    type: draft.type ?? 'journal',
    language: draft.language ?? detectLang(title),
    title,
    authors: draft.authors ?? [],
    year: draft.year ?? '',
    journal: draft.journal,
    volume: draft.volume,
    issue: draft.issue,
    pages: draft.pages,
    doi: draft.doi ? normalizeDoi(draft.doi) : undefined,
    url: draft.url,
    accessDate: draft.accessDate,
    siteName: draft.siteName,
    publisher: draft.publisher,
    abstract: draft.abstract,
    publishedDate: draft.publishedDate,
    thesisType: draft.thesisType,
    status: 'unread',
    tags: draft.tags ?? [],
    quotes: [],
    matrix: {},
    notes: '',
    snapshotText: draft.snapshotText,
    hasPdf: false,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function LibraryProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [ready, setReady] = useState(false);
  const [projects, setProjectsState] = useState<Project[]>([]);
  const [references, setRefsState] = useState<Reference[]>([]);
  const [pdfIds, setPdfIds] = useState<Set<string>>(new Set());
  const [pdfVersions, setPdfVersions] = useState<Record<string, number>>({});
  const [digestIds, setDigestIdsState] = useState<Set<string>>(new Set());
  const [digestVersions, setDigestVersions] = useState<Record<string, number>>({});
  const digestIdsRef = useRef<Set<string>>(new Set());
  const digestTextsRef = useRef<Map<string, string>>(new Map());
  const setDigestIds = useCallback((fn: (prev: Set<string>) => Set<string>) => {
    digestIdsRef.current = fn(digestIdsRef.current);
    setDigestIdsState(digestIdsRef.current);
  }, []);
  const [textsVersion, setTextsVersion] = useState(0);
  const [tagColors, setTagColorsState] = useState<TagColorMap>(() => settings.getTagColors());
  const tagColorsRef = useRef(tagColors);

  const projectsRef = useRef<Project[]>([]);
  const refsRef = useRef<Reference[]>([]);
  const textsRef = useRef<Map<string, string>>(new Map());
  const textsLoaded = useRef<'no' | 'loading' | 'yes'>('no');
  const listeners = useRef(new Set<() => void>());

  const emit = useCallback(() => listeners.current.forEach((fn) => fn()), []);

  const commitProjects = useCallback(
    (next: Project[], silent = false) => {
      projectsRef.current = next;
      setProjectsState(next);
      if (!silent) emit();
    },
    [emit],
  );
  const commitRefs = useCallback(
    (next: Reference[], silent = false) => {
      refsRef.current = next;
      setRefsState(next);
      if (!silent) emit();
    },
    [emit],
  );

  const persist = useCallback(
    (p: Promise<unknown>): Promise<boolean> =>
      p.then(
        () => true,
        (err: unknown) => {
          console.error(err);
          toast(`寫入本機資料庫失敗：${err instanceof Error ? err.message : String(err)}`, { kind: 'error' });
          return false;
        },
      ),
    [toast],
  );

  /* ---------- Local-First：啟動時立即從 IndexedDB 讀取 ---------- */
  useEffect(() => {
    let alive = true;
    db.loadAll()
      .then((data) => {
        if (!alive) return;
        commitProjects(data.projects, true);
        commitRefs(data.references, true);
        setPdfIds(new Set(data.pdfIds));
        setDigestIds(() => new Set(data.digestIds));
        setReady(true);
      })
      .catch((err: unknown) => {
        console.error(err);
        toast('無法開啟本機資料庫（可能是瀏覽器的無痕模式）', { kind: 'error', duration: 0 });
        setReady(true);
      });
    return () => {
      alive = false;
    };
  }, [commitProjects, commitRefs, setDigestIds, toast]);

  const ensureTexts = useCallback(() => {
    if (textsLoaded.current !== 'no') return;
    textsLoaded.current = 'loading';
    Promise.all([db.loadPdfTexts(), db.loadDigestTexts()])
      .then(([map, digests]) => {
        map.forEach((v, k) => {
          if (!textsRef.current.has(k)) textsRef.current.set(k, v);
        });
        digests.forEach((v, k) => {
          if (!digestTextsRef.current.has(k)) digestTextsRef.current.set(k, v);
        });
        textsLoaded.current = 'yes';
        setTextsVersion((v) => v + 1);
      })
      .catch(() => {
        textsLoaded.current = 'no';
      });
  }, []);

  /* ---------- 專案 ---------- */
  const createProject = useCallback(
    (name: string, description?: string) => {
      const now = nowIso();
      const p: Project = { id: uid(), name: name.trim() || '未命名專案', description: description?.trim() || undefined, createdAt: now, updatedAt: now };
      commitProjects([...projectsRef.current, p]);
      void persist(db.putProjects([p]));
      return p;
    },
    [commitProjects, persist],
  );

  const updateProject = useCallback(
    (id: string, patch: Partial<Omit<Project, 'id' | 'createdAt'>>) => {
      const changed: Project[] = [];
      const next = projectsRef.current.map((p) => {
        if (p.id !== id) return p;
        const n = { ...p, ...patch, updatedAt: nowIso() };
        changed.push(n);
        return n;
      });
      if (!changed.length) return;
      commitProjects(next);
      void persist(db.putProjects(changed));
    },
    [commitProjects, persist],
  );

  /* ---------- 文獻：批次更新的共用邏輯 ---------- */
  const mutateRefs = useCallback(
    (ids: Iterable<string>, fn: (r: Reference) => Reference | null): Promise<boolean> => {
      const set = new Set(ids);
      const changed: Reference[] = [];
      const next = refsRef.current.map((r) => {
        if (!set.has(r.id)) return r;
        const n = fn(r);
        if (!n || n === r) return r;
        changed.push(n);
        return n;
      });
      if (!changed.length) return Promise.resolve(true);
      commitRefs(next);
      return persist(db.putReferences(changed));
    },
    [commitRefs, persist],
  );

  const deleteProject = useCallback(
    (id: string) => {
      commitProjects(projectsRef.current.filter((p) => p.id !== id));
      void persist(db.deleteProjects([id]));
      settings.addPurged([{ id, kind: 'project', at: nowIso() }]);
      const affected = refsRef.current.filter((r) => r.projectIds.includes(id)).map((r) => r.id);
      const now = nowIso();
      void mutateRefs(affected, (r) => ({ ...r, projectIds: r.projectIds.filter((x) => x !== id), updatedAt: now }));
    },
    [commitProjects, mutateRefs, persist],
  );

  const addReference = useCallback(
    (draft: RefDraft, projectId: string | null) => {
      const ref = blankReference(draft, projectId);
      commitRefs([ref, ...refsRef.current]);
      void persist(db.putReferences([ref]));
      return ref;
    },
    [commitRefs, persist],
  );

  const updateReference = useCallback(
    (id: string, patch: Partial<Omit<Reference, 'id' | 'createdAt'>>) => {
      const now = nowIso();
      return mutateRefs([id], (r) => ({ ...r, ...patch, updatedAt: now }));
    },
    [mutateRefs],
  );

  const updateReferences = useCallback(
    (ids: string[], fn: (r: Reference) => Partial<Reference> | null) => {
      const now = nowIso();
      return mutateRefs(ids, (r) => {
        const patch = fn(r);
        return patch ? { ...r, ...patch, updatedAt: now } : null;
      });
    },
    [mutateRefs],
  );

  const copyToProject = useCallback(
    (ids: string[], projectId: string) => {
      void updateReferences(ids, (r) => (r.projectIds.includes(projectId) ? null : { projectIds: [...r.projectIds, projectId] }));
    },
    [updateReferences],
  );

  const moveToProject = useCallback(
    (ids: string[], fromId: string | null, toId: string) => {
      void updateReferences(ids, (r) => {
        const rest = r.projectIds.filter((x) => x !== fromId && x !== toId);
        return { projectIds: [...rest, toId] };
      });
    },
    [updateReferences],
  );

  const removeFromProject = useCallback(
    (ids: string[], projectId: string) => {
      void updateReferences(ids, (r) => (r.projectIds.includes(projectId) ? { projectIds: r.projectIds.filter((x) => x !== projectId) } : null));
    },
    [updateReferences],
  );

  const trash = useCallback((ids: string[]) => {
    void updateReferences(ids, () => ({ deletedAt: nowIso() }));
  }, [updateReferences]);
  const restore = useCallback((ids: string[]) => {
    void updateReferences(ids, () => ({ deletedAt: null }));
  }, [updateReferences]);

  const purge = useCallback(
    async (ids: string[]) => {
      const set = new Set(ids);
      // 一併刪除 Google Drive 上的附件（已登入時；失敗不影響本機刪除）
      const files = refsRef.current
        .filter((r) => set.has(r.id))
        .flatMap((r) => [...(r.attachments ?? []).map((a) => a.id), r.cloudPdf?.fileId, r.cloudPdf?.thumbId, r.digest?.cloud?.fileId])
        .filter((x): x is string => Boolean(x));
      if (files.length && getValidToken()) files.forEach((id) => void deleteAttachmentFile(id).catch(() => undefined));
      commitRefs(refsRef.current.filter((r) => !set.has(r.id)));
      setPdfIds((prev) => new Set([...prev].filter((id) => !set.has(id))));
      setDigestIds((prev) => new Set([...prev].filter((id) => !set.has(id))));
      ids.forEach((id) => {
        textsRef.current.delete(id);
        digestTextsRef.current.delete(id);
        invalidateThumbnail(id);
      });
      const at = nowIso();
      settings.addPurged(ids.map<Tombstone>((id) => ({ id, kind: 'reference', at })));
      try {
        await db.deleteReferences(ids);
      } catch (err) {
        toast(`永久刪除失敗：${err instanceof Error ? err.message : String(err)}`, { kind: 'error' });
      }
    },
    [commitRefs, setDigestIds, toast],
  );

  /* ---------- PDF ---------- */
  const attachPdf = useCallback(
    async (refId: string, blob: Blob, name?: string, text?: string, opts?: { stamp?: string }) => {
      const rec: PdfRecord = { id: refId, blob, size: blob.size, name, text, updatedAt: opts?.stamp ?? nowIso() };
      await db.putPdf(rec);
      // 先產生第 1 頁縮圖（側邊預覽用），完成後再遞增版本號讓預覽與閱讀器重新載入
      await createThumbnail(refId, blob);
      setPdfIds((prev) => new Set(prev).add(refId));
      setPdfVersions((v) => ({ ...v, [refId]: (v[refId] ?? 0) + 1 }));
      void updateReference(refId, { hasPdf: true, pdfUpdatedAt: rec.updatedAt });
      void navigator.storage?.persist?.();
      if (text !== undefined) {
        textsRef.current.set(refId, text);
        setTextsVersion((v) => v + 1);
        return;
      }
      // 背景萃取全文供搜尋
      try {
        const ex = await extractPdf(blob);
        await db.putPdf({ ...rec, text: ex.text });
        textsRef.current.set(refId, ex.text);
        setTextsVersion((v) => v + 1);
      } catch {
        /* 加密或損毀的 PDF：仍可閱讀，只是無法全文搜尋 */
      }
    },
    [updateReference],
  );

  const removePdf = useCallback(
    async (refId: string) => {
      await db.deletePdf(refId);
      setPdfIds((prev) => {
        const n = new Set(prev);
        n.delete(refId);
        return n;
      });
      textsRef.current.delete(refId);
      invalidateThumbnail(refId);
      setTextsVersion((v) => v + 1);
      setPdfVersions((v) => ({ ...v, [refId]: (v[refId] ?? 0) + 1 }));
      // 雲端還有副本時仍視為「有 PDF」（其他裝置可下載）
      const cur = refsRef.current.find((r) => r.id === refId);
      void updateReference(refId, { hasPdf: Boolean(cur?.cloudPdf) });
    },
    [updateReference],
  );

  const getPdf = useCallback((refId: string) => db.getPdf(refId), []);

  /* ---------- paper-digest 摘要 PDF（附屬檔，與原始 PDF 分開存放） ---------- */
  const attachDigest = useCallback(
    async (refId: string, blob: Blob, opts?: { name?: string; text?: string; doi?: string; stamp?: string }) => {
      const cur = refsRef.current.find((r) => r.id === refId);
      const name = opts?.name ?? cur?.digest?.name ?? `摘要｜${cur?.title ?? refId}.pdf`;
      const rec: DigestRecord = { id: refId, blob, size: blob.size, name, text: opts?.text, updatedAt: opts?.stamp ?? nowIso() };
      await db.putDigest(rec);
      setDigestIds((prev) => new Set(prev).add(refId));
      setDigestVersions((v) => ({ ...v, [refId]: (v[refId] ?? 0) + 1 }));
      void updateReferences([refId], (r) => {
        const info: DigestInfo = {
          name,
          size: blob.size,
          doi: opts?.doi ?? r.digest?.doi,
          updatedAt: rec.updatedAt,
          // 保留雲端副本資訊：版本較舊時會由雲端同步覆蓋同一個檔案
          cloud: r.digest?.cloud,
        };
        return { digest: info, digestRemovedAt: undefined };
      });
      void navigator.storage?.persist?.();
      if (opts?.text !== undefined) {
        digestTextsRef.current.set(refId, opts.text);
        setTextsVersion((v) => v + 1);
        return;
      }
      try {
        const ex = await extractPdf(blob);
        await db.putDigest({ ...rec, text: ex.text });
        digestTextsRef.current.set(refId, ex.text);
        setTextsVersion((v) => v + 1);
      } catch {
        /* 無法萃取文字：仍可閱讀 */
      }
    },
    [setDigestIds, updateReferences],
  );

  const removeDigest = useCallback(
    async (refId: string) => {
      const cur = refsRef.current.find((r) => r.id === refId);
      await db.deleteDigest(refId);
      setDigestIds((prev) => {
        const n = new Set(prev);
        n.delete(refId);
        return n;
      });
      digestTextsRef.current.delete(refId);
      setTextsVersion((v) => v + 1);
      setDigestVersions((v) => ({ ...v, [refId]: (v[refId] ?? 0) + 1 }));
      const fileId = cur?.digest?.cloud?.fileId;
      if (fileId && getValidToken()) void deleteAttachmentFile(fileId).catch(() => undefined);
      void updateReference(refId, { digest: undefined, digestRemovedAt: nowIso() });
    },
    [setDigestIds, updateReference],
  );

  const getDigest = useCallback((refId: string) => db.getDigest(refId), []);

  /**
   * 同步／匯入後，書目沒有 digest 欄位但本機有摘要檔時：
   * - 其他裝置明確移除過（digestRemovedAt 晚於本機版本）→ 刪掉本機摘要檔
   * - 否則（同步落差或舊備份蓋掉欄位）→ 以本機檔案補回欄位，不讓摘要遺失
   */
  const reconcileDigests = useCallback(
    async (refs: Reference[]) => {
      for (const r of refs) {
        if (r.digest || !digestIdsRef.current.has(r.id)) continue;
        const rec = await db.getDigest(r.id).catch(() => undefined);
        if (!rec) continue;
        if (r.digestRemovedAt && r.digestRemovedAt >= rec.updatedAt) {
          setDigestIds((prev) => {
            const n = new Set(prev);
            n.delete(r.id);
            return n;
          });
          digestTextsRef.current.delete(r.id);
          setDigestVersions((v) => ({ ...v, [r.id]: (v[r.id] ?? 0) + 1 }));
          await db.deleteDigest(r.id).catch(() => undefined);
        } else {
          const name = rec.name ?? `摘要｜${r.title}.pdf`;
          void updateReferences([r.id], (cur) =>
            cur.digest ? null : { digest: { name, size: rec.size, updatedAt: rec.updatedAt }, digestRemovedAt: undefined },
          );
        }
      }
    },
    [setDigestIds, updateReferences],
  );

  /* ---------- 去重 ---------- */
  const findDuplicate = useCallback((draft: RefDraft): Reference | null => {
    const doi = normalizeDoi(draft.doi);
    const nt = draft.title ? normalizeTitle(draft.title) : '';
    for (const r of refsRef.current) {
      if (doi && r.doi && normalizeDoi(r.doi) === doi) return r;
    }
    if (nt.length >= 6) {
      for (const r of refsRef.current) {
        if (normalizeTitle(r.title) === nt) return r;
      }
    }
    return null;
  }, []);

  /* ---------- 匯入／匯出／同步 ---------- */
  const exportFile = useCallback(
    () => toLibraryFile(projectsRef.current, refsRef.current, settings.getPurged(), tagColorsRef.current),
    [],
  );

  /* ---------- 標籤顏色 ---------- */
  const commitTagColors = useCallback((next: TagColorMap, silent = false) => {
    tagColorsRef.current = next;
    setTagColorsState(next);
    settings.setTagColors(next);
    if (!silent) emit();
  }, [emit]);

  const setTagColor = useCallback(
    (name: string, color: TagColor) => {
      const tag = cleanTag(name);
      if (!tag) return;
      commitTagColors({ colors: { ...tagColorsRef.current.colors, [tag]: color }, updatedAt: nowIso() });
    },
    [commitTagColors],
  );

  const tagColorOf = useCallback((name: string) => tagColors.colors[name] ?? autoColor(name), [tagColors]);

  const applyMergedInternal = useCallback(
    async (m: MergedLibrary, silent: boolean) => {
      const oldP = new Map(projectsRef.current.map((p) => [p.id, p]));
      const oldR = new Map(refsRef.current.map((r) => [r.id, r]));
      const newPIds = new Set(m.projects.map((p) => p.id));
      const newRIds = new Set(m.references.map((r) => r.id));
      const putP = m.projects.filter((p) => oldP.get(p.id)?.updatedAt !== p.updatedAt);
      const putR = m.references.filter((r) => oldR.get(r.id)?.updatedAt !== r.updatedAt);
      const delP = [...oldP.keys()].filter((id) => !newPIds.has(id));
      const delR = [...oldR.keys()].filter((id) => !newRIds.has(id));
      settings.setPurged(m.purged);
      if (m.tagColors.updatedAt !== tagColorsRef.current.updatedAt) commitTagColors(m.tagColors, silent);
      commitProjects(m.projects, silent);
      commitRefs(m.references, silent);
      if (delR.length) {
        setPdfIds((prev) => new Set([...prev].filter((id) => newRIds.has(id))));
        setDigestIds((prev) => new Set([...prev].filter((id) => newRIds.has(id))));
        delR.forEach((id) => {
          textsRef.current.delete(id);
          digestTextsRef.current.delete(id);
        });
      }
      void reconcileDigests(putR);
      await Promise.all([db.putProjects(putP), db.putReferences(putR), db.deleteProjects(delP), db.deleteReferences(delR)]);
    },
    [commitProjects, commitRefs, commitTagColors, reconcileDigests, setDigestIds],
  );

  const applyMerged = useCallback((m: MergedLibrary) => applyMergedInternal(m, true), [applyMergedInternal]);

  const importLibrary = useCallback(
    async (file: LibraryFile, mode: 'merge' | 'overwrite') => {
      if (mode === 'merge') {
        const merged = mergeLibraries(
          { projects: projectsRef.current, references: refsRef.current, purged: settings.getPurged(), tagColors: tagColorsRef.current },
          { projects: file.projects, references: file.references, purged: [], tagColors: file.tagColors },
        );
        await applyMergedInternal(merged, false);
        return;
      }
      const keepR = new Set(file.references.map((r) => r.id));
      const keepP = new Set(file.projects.map((p) => p.id));
      const at = nowIso();
      // 覆蓋後被移除的資料寫入墓碑，避免雲端同步又把它們帶回來；匯入的資料一律視為最新版本
      const tombs: Tombstone[] = [
        ...projectsRef.current.filter((p) => !keepP.has(p.id)).map<Tombstone>((p) => ({ id: p.id, kind: 'project', at })),
        ...refsRef.current.filter((r) => !keepR.has(r.id)).map<Tombstone>((r) => ({ id: r.id, kind: 'reference', at })),
      ];
      const purged = [...settings.getPurged().filter((t) => !keepR.has(t.id) && !keepP.has(t.id)), ...tombs];
      const projectsNext = file.projects.map((p) => ({ ...p, updatedAt: at }));
      const refsNext = file.references.map((r) => ({ ...r, updatedAt: at }));
      settings.setPurged(purged);
      if (file.tagColors) commitTagColors({ colors: file.tagColors.colors, updatedAt: at }, true);
      await db.replaceLibrary(projectsNext, refsNext);
      commitProjects(projectsNext);
      commitRefs(refsNext);
      setPdfIds((prev) => new Set([...prev].filter((id) => keepR.has(id))));
      setDigestIds((prev) => new Set([...prev].filter((id) => keepR.has(id))));
      void reconcileDigests(refsNext);
    },
    [applyMergedInternal, commitProjects, commitRefs, commitTagColors, reconcileDigests, setDigestIds],
  );

  const subscribe = useCallback((fn: () => void) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  const active = useMemo(() => references.filter((r) => !r.deletedAt), [references]);
  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    active.forEach((r) => r.tags.forEach((t) => counts.set(t, (counts.get(t) ?? 0) + 1)));
    return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-Hant'));
  }, [active]);

  const api = useMemo<LibraryApi>(
    () => ({
      ready,
      projects,
      references,
      active,
      pdfIds,
      pdfVersions,
      pdfTexts: textsRef.current,
      digestIds,
      digestVersions,
      digestTexts: digestTextsRef.current,
      textsVersion,
      ensureTexts,
      allTags,
      tagColorOf,
      setTagColor,
      createProject,
      updateProject,
      deleteProject,
      addReference,
      updateReference,
      updateReferences,
      copyToProject,
      moveToProject,
      removeFromProject,
      trash,
      restore,
      purge,
      attachPdf,
      removePdf,
      getPdf,
      attachDigest,
      removeDigest,
      getDigest,
      findDuplicate,
      exportFile,
      importLibrary,
      applyMerged,
      subscribe,
    }),
    [
      ready, projects, references, active, pdfIds, pdfVersions, digestIds, digestVersions, textsVersion, ensureTexts, allTags, tagColorOf, setTagColor, createProject, updateProject,
      deleteProject, addReference, updateReference, updateReferences, copyToProject, moveToProject, removeFromProject,
      trash, restore, purge, attachPdf, removePdf, getPdf, attachDigest, removeDigest, getDigest, findDuplicate, exportFile, importLibrary, applyMerged, subscribe,
    ],
  );

  return <LibraryContext.Provider value={api}>{children}</LibraryContext.Provider>;
}
