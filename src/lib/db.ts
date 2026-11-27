import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { PdfRecord, Project, Reference } from '../types';

interface LitlibDB extends DBSchema {
  projects: { key: string; value: Project };
  references: { key: string; value: Reference };
  pdfBlobs: { key: string; value: PdfRecord };
}

let dbPromise: Promise<IDBPDatabase<LitlibDB>> | null = null;

function getDb(): Promise<IDBPDatabase<LitlibDB>> {
  if (!dbPromise) {
    dbPromise = openDB<LitlibDB>('litlib_db', 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('references')) db.createObjectStore('references', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('pdfBlobs')) db.createObjectStore('pdfBlobs', { keyPath: 'id' });
      },
    });
  }
  return dbPromise;
}

export interface LoadedLibrary {
  projects: Project[];
  references: Reference[];
  pdfIds: string[];
}

export async function loadAll(): Promise<LoadedLibrary> {
  const db = await getDb();
  const tx = db.transaction(['projects', 'references', 'pdfBlobs'], 'readonly');
  const [projects, references, pdfIds] = await Promise.all([
    tx.objectStore('projects').getAll(),
    tx.objectStore('references').getAll(),
    tx.objectStore('pdfBlobs').getAllKeys(),
    tx.done,
  ]);
  return { projects, references, pdfIds };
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
  const tx = db.transaction(['references', 'pdfBlobs'], 'readwrite');
  const refs = tx.objectStore('references');
  const pdfs = tx.objectStore('pdfBlobs');
  await Promise.all([...ids.flatMap((id) => [refs.delete(id), pdfs.delete(id)]), tx.done]);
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
  await db.delete('pdfBlobs', id);
}

export interface PdfMeta {
  id: string;
  size: number;
  name?: string;
}

/** 逐筆讀取 PDF 的大小與全文（不把 Blob 內容讀進記憶體） */
export async function listPdfMeta(): Promise<PdfMeta[]> {
  const db = await getDb();
  const out: PdfMeta[] = [];
  let cursor = await db.transaction('pdfBlobs').store.openCursor();
  while (cursor) {
    out.push({ id: cursor.value.id, size: cursor.value.size, name: cursor.value.name });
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

/** 以新資料完整取代 projects 與 references（不動 PDF；孤兒 PDF 一併清除） */
export async function replaceLibrary(projects: Project[], references: Reference[]): Promise<void> {
  const db = await getDb();
  const keep = new Set(references.map((r) => r.id));
  const tx = db.transaction(['projects', 'references', 'pdfBlobs'], 'readwrite');
  const ps = tx.objectStore('projects');
  const rs = tx.objectStore('references');
  const bs = tx.objectStore('pdfBlobs');
  await ps.clear();
  await rs.clear();
  const pdfKeys = await bs.getAllKeys();
  await Promise.all([
    ...projects.map((p) => ps.put(p)),
    ...references.map((r) => rs.put(r)),
    ...pdfKeys.filter((k) => !keep.has(k)).map((k) => bs.delete(k)),
    tx.done,
  ]);
}
