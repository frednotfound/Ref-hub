/**
 * 與同源工具 PDF-editor 的雙向橋接。
 *
 * 主要方式：Ref-Desk 與 PDF-editor 同在 https://frednotfound.github.io 之下（同源），
 * 由 Ref-Desk 開啟的視窗可以直接操作：呼叫 PDF-editor 的 addFiles() 帶入檔案、
 * 接管 saveBlob() 把匯出的 PDF 接回來。PDF-editor 不需要任何修改。
 *
 * 以下為備援方式（PDF-editor 端安裝 pdf-editor-addon/litlib-bridge.js 時使用）：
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

/* -------------------------------------------------------------------------- */
/*  方式一（主要）：直接操作同源的 PDF-editor 視窗，不需修改 PDF-editor             */
/* -------------------------------------------------------------------------- */

/** PDF-editor 頁面上我們會用到的全域函式（classic script 的頂層 function 會掛在 window 上） */
type EditorWindow = Window & {
  addFiles?: (files: File[]) => Promise<void>;
  saveBlob?: (blob: Blob, name: string) => void;
  File: typeof File;
};

export type BridgeNotify = (message: string, kind: 'info' | 'success' | 'error') => void;

/** startBridgeListener 註冊後，直接操作視窗時也走同一個（含去重）的處理流程 */
let activeDeliver: ((docId: string, blob: Blob) => Promise<void>) | null = null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 等 PDF-editor 載入完成；跨來源（例如改用自訂網域）時回傳 false，改走備援方式 */
async function waitForEditor(win: EditorWindow, timeoutMs = 20000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (win.closed) return false;
    try {
      if (
        win.location.href !== 'about:blank' &&
        win.document.readyState === 'complete' &&
        typeof win.addFiles === 'function' &&
        typeof win.saveBlob === 'function'
      ) {
        return true;
      }
    } catch {
      return false; // 不同來源，無法直接操作
    }
    await sleep(150);
  }
  return false;
}

/** 在 PDF-editor 底部放一條提示列（不遮住它的頂部工具列） */
function mountBanner(win: EditorWindow, name: string) {
  const doc = win.document;
  const bar = doc.createElement('div');
  bar.setAttribute('data-litlib', '');
  // PDF-editor 的 body 是整頁高度的直向 flex：提示列當成最後一列，工作台自動縮短，不會蓋住任何內容
  const inFlow = win.getComputedStyle(doc.body).display === 'flex';
  bar.style.cssText =
    (inFlow ? 'flex:none;position:relative;' : 'position:fixed;left:0;right:0;bottom:0;') +
    'z-index:2147483646;display:flex;align-items:center;gap:10px;padding:8px 14px;' +
    'background:#334155;color:#fff;font:13px/1.4 Inter,"Noto Sans TC","PingFang TC","Microsoft JhengHei",system-ui,sans-serif;' +
    'box-shadow:0 -2px 8px rgba(15,23,42,.12)';
  // PDF-editor 自己的提示訊息往上移，避免與提示列重疊
  const style = doc.createElement('style');
  style.textContent = '.toasts{bottom:calc(64px + env(safe-area-inset-bottom)) !important}';
  doc.head.appendChild(style);
  const brand = doc.createElement('b');
  brand.textContent = '📚 Ref-Desk';
  // 檔名獨立顯示（太長時截斷），操作說明放在後面且允許換行，確保一定看得到
  const file = doc.createElement('span');
  file.textContent = `「${name}」`;
  file.title = name;
  file.style.cssText = 'flex:none;max-width:28%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.7';
  const msg = doc.createElement('span');
  msg.style.cssText = 'flex:1;min-width:0;font-weight:500';
  const label = doc.createElement('label');
  label.style.cssText = 'display:flex;align-items:center;gap:4px;cursor:pointer;opacity:.85;white-space:nowrap';
  const check = doc.createElement('input');
  check.type = 'checkbox';
  check.style.margin = '0';
  label.append(check, doc.createTextNode(' 同時下載到電腦'));
  const close = doc.createElement('button');
  close.textContent = '回到 Ref-Desk';
  close.style.cssText = 'border:0;border-radius:6px;padding:5px 10px;background:#fff;color:#0f172a;font:inherit;font-weight:600;cursor:pointer;white-space:nowrap';
  bar.append(brand, file, msg, label, close);
  doc.body.appendChild(bar);
  const setMsg = (text: string) => {
    msg.textContent = text;
    msg.title = text;
  };
  setMsg('正在載入 PDF…');
  return { setMsg, alsoDownload: () => check.checked, closeButton: close };
}

async function driveEditor(win: EditorWindow, docId: string, name: string, blob: Blob, notify?: BridgeNotify): Promise<boolean> {
  if (!(await waitForEditor(win))) return false;
  const addFiles = win.addFiles;
  const originalSave = win.saveBlob;
  if (!addFiles || !originalSave) return false;

  const banner = mountBanner(win, name);

  // 接管匯出：PDF 直接傳回 Ref-Desk，其他格式（ZIP、圖片）維持原本的下載
  win.saveBlob = (out: Blob, outName: string) => {
    const isPdf = /\.pdf$/i.test(outName) || /pdf/i.test(out.type);
    if (!isPdf) {
      originalSave(out, outName);
      return;
    }
    if (banner.alsoDownload()) originalSave(out, outName);
    const copy = new Blob([out], { type: 'application/pdf' }); // 轉成 Ref-Desk 視窗的 Blob
    banner.setMsg('正在儲存至 Ref-Desk…');
    const deliver = activeDeliver;
    if (!deliver) {
      banner.setMsg('Ref-Desk 分頁已關閉，請勾選「同時下載到電腦」後再匯出一次。');
      return;
    }
    void deliver(docId, copy).then(
      () => banner.setMsg(`✓ 已儲存至 Ref-Desk（${Math.round(copy.size / 1024).toLocaleString()} KB）。可繼續編輯，再按一次「匯出 PDF」會更新。`),
      () => banner.setMsg('傳回失敗，請勾選「同時下載到電腦」後再匯出一次。'),
    );
  };

  banner.closeButton.addEventListener('click', () => {
    // 清空 PDF-editor 的頁面清單，避免關閉時跳出「確定離開？」
    try {
      (win as unknown as { eval: (code: string) => unknown }).eval('S.pages.length = 0');
    } catch {
      /* ignore */
    }
    window.focus();
    win.close();
  });

  try {
    await addFiles([new win.File([blob], name, { type: 'application/pdf' })]);
    banner.setMsg('💡 編輯完成後，按右上角「匯出 PDF」→「匯出」，即可儲存至 Ref-Desk');
    return true;
  } catch (err) {
    banner.setMsg('載入失敗，請手動加入檔案。');
    notify?.(`PDF-editor 載入失敗：${err instanceof Error ? err.message : String(err)}`, 'error');
    return true;
  }
}

/**
 * 「裁切／編輯 PDF」：必須在點擊事件中同步呼叫（避免新分頁被彈出視窗封鎖），Blob 以 Promise 傳入。
 * 先嘗試直接操作同源視窗；不行時才改用共享 IndexedDB／postMessage（需要 PDF-editor 安裝外掛）。
 */
export function openInPdfEditor(docId: string, name: string, blobPromise: Promise<Blob | undefined>, notify?: BridgeNotify): void {
  const url = `${PDF_EDITOR_URL}?docId=${encodeURIComponent(docId)}&origin=litlib`;
  const win = window.open(url, '_blank') as EditorWindow | null;
  if (!win) {
    notify?.('瀏覽器封鎖了新分頁，請允許此網站開啟彈出視窗', 'error');
    return;
  }
  void (async () => {
    const blob = await blobPromise;
    if (!blob) {
      notify?.('找不到這篇文獻的 PDF', 'error');
      return;
    }
    if (await driveEditor(win, docId, name, blob, notify)) return;
    if (win.closed) return;
    // 備援：寫入共享 IndexedDB，交給 PDF-editor 端的外掛（若有安裝）
    const db = await openBridge();
    const rec: ExchangeRecord = { docId, blob, name, origin: 'litlib', status: 'pending', updatedAt: Date.now() };
    await db.put(STORE, rec, docId);
    getChannel()?.postMessage({ type: 'PDF_READY', docId, name });
    try {
      win.postMessage({ type: 'LITLIB_PDF', docId, blob, name }, PDF_EDITOR_ORIGIN);
    } catch {
      /* ignore */
    }
    notify?.('無法自動帶入 PDF-editor，請在 PDF-editor 手動加入檔案', 'info');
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
  activeDeliver = deliver;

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
    if (activeDeliver === deliver) activeDeliver = null;
    window.removeEventListener('message', onMessage);
    ch?.removeEventListener('message', onChannel);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVisible);
  };
}
