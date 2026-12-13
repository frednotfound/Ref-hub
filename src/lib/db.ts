import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { DigestRecord, PdfRecord, Project, Reference, ThumbRecord } from '../types';

interface LitlibDB extends DBSchema {
  projects: { key: string; value: Project };
  references: { key: string; value: Reference };
  pdfBlobs: { key: string; value: PdfRecord };
  /** v2：PDF 第 1 頁縮圖快取（側邊預覽用） */
  thumbs: { key: string; value: ThumbRecord };
  /** v3：paper-digest 摘要 PDF（以文獻 id 為鍵，與原始 PDF 分開存放） */
  digests: { key: string; value: DigestRecord };
}

let dbPromise: Promise<IDBPDatabase<LitlibDB>> | null = null;

function getDb(): Promise<IDBPDatabase<LitlibDB>> {
  if (!dbPromise) {
    dbPromise = openDB<LitlibDB>('litlib_db', 3, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('references')) db.createObjectStore('references', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('pdfBlobs')) db.createObjectStore('pdfBlobs', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('thumbs')) db.createObjectStore('thumbs', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('digests')) db.createObjectStore('digests', { keyPath: 'id' });
      },
    });
  }
  return dbPromise;
}

export interface LoadedLibrary {
  projects: Project[];
  references: Reference[];
  pdfIds: string[];
  digestIds: string[];
}

export async function loadAll(): Promise<LoadedLibrary> {
  const db = await getDb();
  const tx = db.transaction(['projects', 'references', 'pdfBlobs', 'digests'], 'readonly');
  const [projects, references, pdfIds, digestIds] = await Promise.all([
    tx.objectStore('projects').getAll(),
    tx.objectStore('references').getAll(),
    tx.objectStore('pdfBlobs').getAllKeys(),
    tx.objectStore('digests').getAllKeys(),
    tx.done,
  ]);
  return { projects, references, pdfIds, digestIds };
}

export async function putProjects(items: Project[]): Promise<void> {
  if (!items.length) return;
  const db = await getDb();
  const tx = db.transaction('projects', 'readwrite');
  await Promise.all([...items.map((p) => tx.store.put(p)), tx.done]);
}

export async function deleteProjects(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const db = await getDb();
  const tx = db.transaction('projects', 'readwrite');
  await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done]);
}

export async function putReferences(items: Reference[]): Promise<void> {
  if (!items.length) return;
  const db = await getDb();
  const tx = db.transaction('references', 'readwrite');
  await Promise.all([...items.map((r) => tx.store.put(r)), tx.done]);
}

/** 永久刪除文獻（同時清除 PDF 以釋放空間） */
export async function deleteReferences(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const db = await getDb();
  const tx = db.transaction(['references', 'pdfBlobs', 'thumbs', 'digests'], 'readwrite');
  const refs = tx.objectStore('references');
  const pdfs = tx.objectStore('pdfBlobs');
  const thumbs = tx.objectStore('thumbs');
  const digests = tx.objectStore('digests');
  await Promise.all([...ids.flatMap((id) => [refs.delete(id), pdfs.delete(id), thumbs.delete(id), digests.delete(id)]), tx.done]);
}

export async function getPdf(id: string): Promise<PdfRecord | undefined> {
  const db = await getDb();
  return db.get('pdfBlobs', id);
}

export async function putPdf(rec: PdfRecord): Promise<void> {
  const db = await getDb();
  await db.put('pdfBlobs', rec);
}

export async function deletePdf(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['pdfBlobs', 'thumbs'], 'readwrite');
  await Promise.all([tx.objectStore('pdfBlobs').delete(id), tx.objectStore('thumbs').delete(id), tx.done]);
}

/* ---------- paper-digest 摘要 PDF ---------- */

export async function getDigest(id: string): Promise<DigestRecord | undefined> {
  const db = await getDb();
  return db.get('digests', id);
}

export async function putDigest(rec: DigestRecord): Promise<void> {
  const db = await getDb();
  await db.put('digests', rec);
}

export async function deleteDigest(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('digests', id);
}

export async function loadDigestTexts(): Promise<Map<string, string>> {
  const db = await getDb();
  const map = new Map<string, string>();
  let cursor = await db.transaction('digests').store.openCursor();
  while (cursor) {
    if (cursor.value.text) map.set(cursor.value.id, cursor.value.text);
    cursor = await cursor.continue();
  }
  return map;
}

/** 每筆縮圖的大小（儲存空間統計用） */
export async function listThumbSizes(): Promise<Map<string, number>> {
  const db = await getDb();
  const out = new Map<string, number>();
  let cursor = await db.transaction('thumbs').store.openCursor();
  while (cursor) {
    out.set(cursor.value.id, cursor.value.blob.size);
    cursor = await cursor.continue();
  }
  return out;
}

export async function getThumb(id: string): Promise<ThumbRecord | undefined> {
  const db = await getDb();
  return db.get('thumbs', id);
}

export async function putThumb(rec: ThumbRecord): Promise<void> {
  const db = await getDb();
  await db.put('thumbs', rec);
}

export async function deleteThumb(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('thumbs', id);
}

export interface PdfMeta {
  id: string;
  size: number;
  name?: string;
  updatedAt: string;
  /** 萃取全文所佔的位元組（UTF-8 估算） */
  textBytes: number;
}

/** 逐筆讀取 PDF 的大小與全文（不把 Blob 內容讀進記憶體） */
export async function listPdfMeta(): Promise<PdfMeta[]> {
  const db = await getDb();
  const out: PdfMeta[] = [];
  let cursor = await db.transaction('pdfBlobs').store.openCursor();
  while (cursor) {
    const text = cursor.value.text ?? '';
    out.push({
      id: cursor.value.id,
      size: cursor.value.size,
      name: cursor.value.name,
      updatedAt: cursor.value.updatedAt,
      textBytes: text ? new Blob([text]).size : 0,
    });
    cursor = await cursor.continue();
  }
  return out;
}

export async function loadPdfTexts(): Promise<Map<string, string>> {
  const db = await getDb();
  const map = new Map<string, string>();
  let cursor = await db.transaction('pdfBlobs').store.openCursor();
  while (cursor) {
    if (cursor.value.text) map.set(cursor.value.id, cursor.value.text);
    cursor = await cursor.continue();
  }
  return map;
}

/** 以新資料完整取代 projects 與 references（不動 PDF；孤兒 PDF／摘要一併清除） */
export async function replaceLibrary(projects: Project[], references: Reference[]): Promise<void> {
  const db = await getDb();
  const keep = new Set(references.map((r) => r.id));
  const tx = db.transaction(['projects', 'references', 'pdfBlobs', 'thumbs', 'digests'], 'readwrite');
  const ps = tx.objectStore('projects');
  const rs = tx.objectStore('references');
  const bs = tx.objectStore('pdfBlobs');
  const ts = tx.objectStore('thumbs');
  const ds = tx.objectStore('digests');
  await ps.clear();
  await rs.clear();
  const pdfKeys = await bs.getAllKeys();
  const thumbKeys = await ts.getAllKeys();
  const digestKeys = await ds.getAllKeys();
  await Promise.all([
    ...projects.map((p) => ps.put(p)),
    ...references.map((r) => rs.put(r)),
    ...pdfKeys.filter((k) => !keep.has(k)).map((k) => bs.delete(k)),
    ...thumbKeys.filter((k) => !keep.has(k)).map((k) => ts.delete(k)),
    ...digestKeys.filter((k) => !keep.has(k)).map((k) => ds.delete(k)),
    tx.done,
  ]);
}
