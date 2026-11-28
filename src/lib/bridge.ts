/**
 * 與同源工具 PDF-editor 的雙向橋接。
 *
 * 傳送：
 *   1. 以新分頁開啟 PDF-editor（?docId=...&origin=litlib）
 *   2. 將 Blob 寫入同源共享 IndexedDB：shared_pdf_bridge / exchange / key = docId
 *   3. 以 BroadcastChannel('shared_pdf_bridge') 廣播 PDF_READY；若 PDF-editor 回送
 *      PDF_EDITOR_READY，亦直接以 postMessage 回傳 Blob（雙保險）
 *
 * 接收（任一管道皆可）：
 *   - window.postMessage({ type: 'PDF_EDITED', docId, blob })（驗證 origin）
 *   - BroadcastChannel 同格式訊息
 *   - localStorage 'shared_pdf_bridge:edited' 的 storage 事件 + exchange 中 status='edited' 的紀錄
 *   - 視窗重新取得焦點時掃描 exchange 中已編輯的紀錄
 */
import { openDB, type IDBPDatabase } from 'idb';

export const PDF_EDITOR_ORIGIN = 'https://frednotfound.github.io';
export const PDF_EDITOR_URL = 'https://frednotfound.github.io/PDF-editor/';

const BRIDGE_DB = 'shared_pdf_bridge';
const STORE = 'exchange';
const CHANNEL = 'shared_pdf_bridge';
const STORAGE_KEY = 'shared_pdf_bridge:edited';

export interface ExchangeRecord {
  docId: string;
  blob: Blob;
  name?: string;
  origin: 'litlib' | 'pdf-editor';
  status: 'pending' | 'edited';
  updatedAt: number;
}

let bridgePromise: Promise<IDBPDatabase> | null = null;

/** 不指定版本開啟，避免與 PDF-editor 端版本號衝突；缺 store 時才升版建立 */
async function openBridge(): Promise<IDBPDatabase> {
  if (bridgePromise) return bridgePromise;
  bridgePromise = (async () => {
    const db = await openDB(BRIDGE_DB);
    if (db.objectStoreNames.contains(STORE)) return db;
    const next = db.version + 1;
    db.close();
    return openDB(BRIDGE_DB, next, {
      upgrade(up) {
        if (!up.objectStoreNames.contains(STORE)) up.createObjectStore(STORE);
      },
    });
  })().catch((err) => {
    bridgePromise = null;
    throw err;
  });
  return bridgePromise;
}

const allowedOrigins = () => new Set([PDF_EDITOR_ORIGIN, window.location.origin]);

let channel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channel) channel = new BroadcastChannel(CHANNEL);
  return channel;
}

/**
 * 必須在點擊事件中同步呼叫（避免彈出視窗被封鎖），Blob 以 Promise 傳入。
 */
export function openInPdfEditor(docId: string, name: string, blobPromise: Promise<Blob | undefined>): void {
  const url = `${PDF_EDITOR_URL}?docId=${encodeURIComponent(docId)}&origin=litlib`;
  const win = window.open(url, '_blank');
  void (async () => {
    const blob = await blobPromise;
    if (!blob) return;
    const db = await openBridge();
    const rec: ExchangeRecord = { docId, blob, name, origin: 'litlib', status: 'pending', updatedAt: Date.now() };
    await db.put(STORE, rec, docId);
    getChannel()?.postMessage({ type: 'PDF_READY', docId, name });
    // 若對方已載入完成，也嘗試直接送出
    try {
      win?.postMessage({ type: 'LITLIB_PDF', docId, blob, name }, PDF_EDITOR_ORIGIN);
    } catch {
      /* 尚未載入時會失敗，等待 PDF_EDITOR_READY */
    }
  })();
}

export type EditedHandler = (docId: string, blob: Blob) => void | Promise<void>;

export function startBridgeListener(onEdited: EditedHandler): () => void {
  // PDF-editor 會同時透過 postMessage、BroadcastChannel、IndexedDB 三個管道回傳同一份檔案：
  // 同一文獻、相同大小的檔案在 15 秒內只處理一次
  const recent = new Map<string, { size: number; at: number }>();

  const deliver = async (docId: string, blob: Blob) => {
    const prev = recent.get(docId);
    if (prev && prev.size === blob.size && Date.now() - prev.at < 15_000) return;
    recent.set(docId, { size: blob.size, at: Date.now() });
    await onEdited(docId, blob);
    try {
      const db = await openBridge();
      await db.delete(STORE, docId);
    } catch {
      /* ignore */
    }
  };

  const scanEdited = async () => {
    try {
      const db = await openBridge();
      const keys = (await db.getAllKeys(STORE)) as string[];
      for (const k of keys) {
        const rec = (await db.get(STORE, k)) as ExchangeRecord | undefined;
        if (rec && rec.blob instanceof Blob && (rec.status === 'edited' || rec.origin === 'pdf-editor')) {
          await deliver(rec.docId ?? k, rec.blob);
        }
      }
    } catch {
      /* bridge DB 不存在或不可用 */
    }
  };

  const replyWithPdf = async (docId: string, target: MessageEventSource | null, origin: string) => {
    try {
      const db = await openBridge();
      const rec = (await db.get(STORE, docId)) as ExchangeRecord | undefined;
      if (rec?.blob && target && 'postMessage' in target) {
        (target as Window).postMessage({ type: 'LITLIB_PDF', docId, blob: rec.blob, name: rec.name }, origin);
      }
    } catch {
      /* ignore */
    }
  };

  type BridgeMsg = { type?: string; docId?: string; blob?: unknown };
  const handle = (data: BridgeMsg, source: MessageEventSource | null, origin: string) => {
    if (!data || typeof data !== 'object' || typeof data.docId !== 'string') return;
    if (data.type === 'PDF_EDITED') {
      if (data.blob instanceof Blob) void deliver(data.docId, data.blob);
      else void scanEdited();
    } else if (data.type === 'PDF_EDITOR_READY') {
      void replyWithPdf(data.docId, source, origin);
    }
  };

  const onMessage = (e: MessageEvent) => {
    if (!allowedOrigins().has(e.origin)) return;
    handle(e.data as BridgeMsg, e.source, e.origin);
  };
  const ch = getChannel();
  const onChannel = (e: MessageEvent) => {
    const data = e.data as BridgeMsg;
    if (data?.type === 'PDF_EDITED') handle(data, null, window.location.origin);
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY && e.newValue) void scanEdited();
  };
  const onFocus = () => void scanEdited();
  const onVisible = () => {
    if (document.visibilityState === 'visible') void scanEdited();
  };

  window.addEventListener('message', onMessage);
  ch?.addEventListener('message', onChannel);
  window.addEventListener('storage', onStorage);
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVisible);
  void scanEdited();

  return () => {
    window.removeEventListener('message', onMessage);
    ch?.removeEventListener('message', onChannel);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVisible);
  };
}
