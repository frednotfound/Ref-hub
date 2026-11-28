/**
 * PDF 第 1 頁縮圖快取（側邊預覽用）。
 *
 * - 匯入／更換 PDF 時產生寬約 400px 的 WebP（不支援時改 JPEG），通常 15–40KB，存入 IndexedDB `thumbs`。
 * - 舊資料沒有縮圖時，第一次預覽才產生並回寫快取。
 * - 記憶體中再保留少量 object URL（LRU），快速上下切換文獻時不重複讀取 IndexedDB。
 */
import { deleteThumb, getPdf, getThumb, putThumb } from './db';
import { loadPdfjs } from './pdf';
import { nowIso } from './util';

export const THUMB_WIDTH = 400;
const MEMORY_LIMIT = 40;

const urlCache = new Map<string, string>();
const inflight = new Map<string, Promise<string | null>>();

function remember(id: string, url: string): string {
  const old = urlCache.get(id);
  if (old && old !== url) URL.revokeObjectURL(old);
  urlCache.delete(id);
  urlCache.set(id, url);
  while (urlCache.size > MEMORY_LIMIT) {
    const oldest = urlCache.keys().next().value as string;
    URL.revokeObjectURL(urlCache.get(oldest) as string);
    urlCache.delete(oldest);
  }
  return url;
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** 把 PDF 第 1 頁渲染成低容量圖片 */
export async function renderThumbnail(pdf: Blob, width = THUMB_WIDTH): Promise<Blob> {
  const lib = await loadPdfjs();
  const task = lib.getDocument({ data: new Uint8Array(await pdf.arrayBuffer()) });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / base.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    await page.render({ canvas, viewport }).promise;
    const webp = await canvasToBlob(canvas, 'image/webp', 0.72);
    if (webp && webp.type === 'image/webp') return webp;
    const jpeg = await canvasToBlob(canvas, 'image/jpeg', 0.75);
    if (!jpeg) throw new Error('縮圖編碼失敗');
    return jpeg;
  } finally {
    await task.destroy();
  }
}

/** 產生縮圖並寫入快取（匯入或更換 PDF 時呼叫） */
export function createThumbnail(id: string, pdf: Blob): Promise<string | null> {
  invalidateThumbnail(id);
  const job = (async () => {
    try {
      const blob = await renderThumbnail(pdf);
      await putThumb({ id, blob, width: THUMB_WIDTH, updatedAt: nowIso() });
      return remember(id, URL.createObjectURL(blob));
    } catch {
      return null; // 加密或損毀的 PDF：預覽窗格改顯示無縮圖狀態
    } finally {
      inflight.delete(id);
    }
  })();
  inflight.set(id, job);
  return job;
}

/**
 * 取得縮圖 URL：記憶體 → IndexedDB → 由本機 PDF 產生 → （提供時）從雲端下載。
 * fetchRemote 用於本機沒有 PDF、但 Google Drive 上有縮圖的情況（例如手機）。
 */
export function getThumbnailUrl(id: string, fetchRemote?: () => Promise<Blob | null>): Promise<string | null> {
  const hit = urlCache.get(id);
  if (hit) {
    remember(id, hit);
    return Promise.resolve(hit);
  }
  const pending = inflight.get(id);
  if (pending) return pending;
  const job = loadOrCreate(id, fetchRemote);
  inflight.set(id, job);
  void job.finally(() => {
    if (inflight.get(id) === job) inflight.delete(id);
  });
  return job;
}

async function loadOrCreate(id: string, fetchRemote?: () => Promise<Blob | null>): Promise<string | null> {
  try {
    const rec = await getThumb(id);
    if (rec?.blob) return remember(id, URL.createObjectURL(rec.blob));
    const pdf = await getPdf(id);
    if (!pdf?.blob) {
      const remote = fetchRemote ? await fetchRemote() : null;
      if (!remote) return null;
      await putThumb({ id, blob: remote, width: THUMB_WIDTH, updatedAt: nowIso() });
      return remember(id, URL.createObjectURL(remote));
    }
    // 舊資料沒有縮圖：第一次預覽時產生並回寫快取
    return await createThumbnail(id, pdf.blob);
  } catch {
    return null;
  }
}

/** PDF 被替換或刪除時清除記憶體快取；deleteFromDb 為 true 時一併刪除 IndexedDB 紀錄 */
export function invalidateThumbnail(id: string, deleteFromDb = false): void {
  const url = urlCache.get(id);
  if (url) URL.revokeObjectURL(url);
  urlCache.delete(id);
  if (deleteFromDb) void deleteThumb(id).catch(() => undefined);
}
