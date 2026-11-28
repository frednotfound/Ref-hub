/*!
 * LitLib ↔ PDF-editor 橋接外掛（放進 PDF-editor 專案，不需修改 PDF-editor 原本的程式）
 *
 * 安裝：把本檔放在 PDF-editor 的 index.html 旁邊，並在 </body> 前加一行：
 *   <script src="./litlib-bridge.js"></script>
 *
 * 只在網址帶有 ?docId=...&origin=litlib 時啟動（也就是從 LitLib 按「裁切／編輯 PDF」開啟時）：
 *   1. 從同源共享的 IndexedDB（shared_pdf_bridge / exchange）讀取 PDF，
 *      自動放進頁面的檔案選擇欄位（等同使用者按「選擇檔案」），不必再下載、上傳。
 *   2. 使用者按 PDF-editor 原本的「匯出 PDF」時，攔截這次下載，直接把結果傳回 LitLib
 *      （postMessage + BroadcastChannel + IndexedDB 三重保險），LitLib 會即時更新閱讀器。
 *   3. 頁面底部顯示一條提示列（不遮住 PDF-editor 的工具列），可選擇「同時下載到電腦」或「傳回並關閉分頁」。
 */
(() => {
  'use strict';

  const params = new URLSearchParams(location.search);
  const docId = params.get('docId');
  if (!docId || params.get('origin') !== 'litlib') return;

  const BRIDGE_DB = 'shared_pdf_bridge';
  const STORE = 'exchange';
  const CHANNEL = 'shared_pdf_bridge';
  const STORAGE_KEY = 'shared_pdf_bridge:edited';
  const ORIGIN = location.origin;

  const state = {
    name: 'document.pdf',
    loaded: false,
    lastBlob: null,
    alsoDownload: false,
  };

  /* ------------------------------ IndexedDB ------------------------------ */

  function openBridge() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(BRIDGE_DB);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => {
        const db = req.result;
        if (db.objectStoreNames.contains(STORE)) return resolve(db);
        // 資料庫存在但沒有 store：升版建立
        const version = db.version + 1;
        db.close();
        const up = indexedDB.open(BRIDGE_DB, version);
        up.onupgradeneeded = () => up.result.createObjectStore(STORE);
        up.onsuccess = () => resolve(up.result);
        up.onerror = () => reject(up.error);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function idb(mode, fn) {
    const db = await openBridge();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }

  /* ------------------------------ 提示列 ------------------------------ */

  const bar = document.createElement('div');
  bar.setAttribute('data-litlib-bridge', '');
  bar.style.cssText = [
    'position:fixed', 'bottom:0', 'left:0', 'right:0', 'z-index:2147483646',
    'display:flex', 'align-items:center', 'gap:10px', 'padding:8px 14px',
    'background:#334155', 'color:#fff', 'font:13px/1.4 Inter,"Noto Sans TC","PingFang TC","Microsoft JhengHei",system-ui,sans-serif',
    'box-shadow:0 -2px 8px rgba(15,23,42,.18)',
  ].join(';');
  bar.innerHTML = `
    <span style="font-weight:600">📚 LitLib</span>
    <span data-msg style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">正在載入文獻 PDF…</span>
    <label style="display:flex;align-items:center;gap:4px;cursor:pointer;opacity:.85">
      <input data-dl type="checkbox" style="margin:0"> 同時下載到電腦
    </label>
    <button data-send disabled style="border:0;border-radius:6px;padding:5px 10px;background:#fff;color:#0f172a;font:inherit;font-weight:600;cursor:pointer;opacity:.5">傳回 LitLib 並關閉</button>
    <button data-hide title="隱藏提示列" style="border:0;background:transparent;color:#fff;font-size:16px;cursor:pointer;opacity:.7">×</button>`;
  const msg = bar.querySelector('[data-msg]');
  const sendBtn = bar.querySelector('[data-send]');
  bar.querySelector('[data-dl]').addEventListener('change', (e) => {
    state.alsoDownload = e.target.checked;
  });
  bar.querySelector('[data-hide]').addEventListener('click', () => bar.remove());
  sendBtn.addEventListener('click', async () => {
    if (!state.lastBlob) return;
    await sendBack(state.lastBlob);
    try {
      window.opener && window.opener.focus();
    } catch (_) {
      /* ignore */
    }
    window.close();
  });
  const setMsg = (text) => {
    msg.textContent = text;
  };

  function mountBar() {
    if (!document.body.contains(bar)) document.body.appendChild(bar);
  }

  /* ------------------------------ 1. 載入 PDF ------------------------------ */

  async function readFromBridge() {
    // LitLib 先開分頁、再寫入 IndexedDB，所以最多輪詢 8 秒
    for (let i = 0; i < 40; i++) {
      try {
        const rec = await idb('readonly', (s) => s.get(docId));
        if (rec && rec.blob instanceof Blob && rec.origin === 'litlib') return rec;
      } catch (_) {
        /* 稍後再試 */
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    return null;
  }

  function waitForOpenerPdf(timeoutMs) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        window.removeEventListener('message', onMsg);
        resolve(null);
      }, timeoutMs);
      function onMsg(e) {
        if (e.origin !== ORIGIN) return;
        const d = e.data;
        if (d && d.type === 'LITLIB_PDF' && d.docId === docId && d.blob instanceof Blob) {
          clearTimeout(timer);
          window.removeEventListener('message', onMsg);
          resolve({ blob: d.blob, name: d.name });
        }
      }
      window.addEventListener('message', onMsg);
      try {
        window.opener && window.opener.postMessage({ type: 'PDF_EDITOR_READY', docId }, ORIGIN);
      } catch (_) {
        /* ignore */
      }
    });
  }

  function findFileInput() {
    const inputs = Array.from(document.querySelectorAll('input[type="file"]')).filter((i) => !i.closest('[data-litlib-bridge]'));
    return (
      inputs.find((i) => /pdf/i.test(i.accept || '')) ||
      inputs.find((i) => !i.accept || i.accept === '*' || i.accept === '*/*') ||
      inputs[0] ||
      null
    );
  }

  function dropTarget() {
    const candidates = Array.from(document.querySelectorAll('[class*="drop" i],[id*="drop" i],[class*="upload" i],[id*="upload" i]'));
    return candidates.find((el) => el.offsetParent !== null) || document.body;
  }

  /** 把檔案交給 PDF-editor：優先模擬「選擇檔案」，找不到欄位時改用模擬拖放 */
  function injectFile(file) {
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = findFileInput();
    if (input) {
      input.files = dt.files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    const target = dropTarget();
    for (const type of ['dragenter', 'dragover', 'drop']) {
      target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    }
    return true;
  }

  async function waitForInput(timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (findFileInput()) return true;
      await new Promise((r) => setTimeout(r, 150));
    }
    return false;
  }

  async function load() {
    mountBar();
    let rec = await readFromBridge();
    if (!rec) rec = await waitForOpenerPdf(4000);
    if (!rec) {
      setMsg('找不到 LitLib 傳來的 PDF，請回到 LitLib 重新按「裁切／編輯 PDF」。');
      return;
    }
    state.name = rec.name || state.name;
    const file = new File([rec.blob], state.name, { type: 'application/pdf' });
    await waitForInput(3000); // 等 PDF-editor 初始化完成
    injectFile(file);
    state.loaded = true;
    setMsg(`已載入「${state.name}」。編輯完成後按 PDF-editor 的「匯出 PDF」，結果會自動傳回 LitLib。`);
  }

  /* ------------------------------ 2. 攔截匯出並傳回 ------------------------------ */

  // 保存 blob URL 對應的 Blob（有些程式在 click 之後立刻 revoke，fetch 會失敗）
  const blobByUrl = new Map();
  const origCreate = URL.createObjectURL.bind(URL);
  URL.createObjectURL = function (obj) {
    const url = origCreate(obj);
    if (obj instanceof Blob) {
      blobByUrl.set(url, obj);
      if (blobByUrl.size > 50) blobByUrl.delete(blobByUrl.keys().next().value);
    }
    return url;
  };

  async function sendBack(blob) {
    const pdf = blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
    try {
      window.opener && window.opener.postMessage({ type: 'PDF_EDITED', docId, blob: pdf }, ORIGIN);
    } catch (_) {
      /* ignore */
    }
    try {
      const ch = new BroadcastChannel(CHANNEL);
      ch.postMessage({ type: 'PDF_EDITED', docId, blob: pdf });
      ch.close();
    } catch (_) {
      /* ignore */
    }
    try {
      await idb('readwrite', (s) =>
        s.put({ docId, blob: pdf, name: state.name, origin: 'pdf-editor', status: 'edited', updatedAt: Date.now() }, docId),
      );
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ docId, t: Date.now() }));
    } catch (_) {
      /* ignore */
    }
  }

  async function blobFromAnchor(a) {
    const href = a.href;
    if (blobByUrl.has(href)) return blobByUrl.get(href);
    if (href.startsWith('blob:') || href.startsWith('data:')) {
      const res = await fetch(href);
      return res.blob();
    }
    return null;
  }

  function looksLikePdf(a, blob) {
    const name = (a.getAttribute('download') || '').toLowerCase();
    return name.endsWith('.pdf') || (blob && /pdf/i.test(blob.type));
  }

  /** 若是 PDF 下載就攔下來傳回 LitLib；回傳 true 代表要取消原本的下載 */
  function handleAnchor(a) {
    if (!state.loaded || !a.hasAttribute('download')) return false;
    const href = a.getAttribute('href') || '';
    if (!/^(blob:|data:)/.test(href)) return false;
    if (!looksLikePdf(a, blobByUrl.get(a.href))) return false;
    blobFromAnchor(a)
      .then(async (blob) => {
        if (!blob) return;
        state.lastBlob = blob;
        await sendBack(blob);
        sendBtn.disabled = false;
        sendBtn.style.opacity = '1';
        const kb = Math.round(blob.size / 1024);
        setMsg(`✓ 已傳回 LitLib（${kb.toLocaleString()} KB），可直接關閉此分頁，或繼續編輯後再匯出。`);
      })
      .catch(() => setMsg('傳回 LitLib 失敗，請勾選「同時下載到電腦」後再匯出一次。'));
    return !state.alsoDownload;
  }

  // 情況 A：連結在頁面中（含 a.click() 與程式觸發的 click 事件）→ 捕獲階段攔截
  document.addEventListener(
    'click',
    (e) => {
      const a = e.target instanceof Element ? e.target.closest('a[download]') : null;
      if (a && handleAnchor(a)) e.preventDefault();
    },
    true,
  );

  // 情況 B：建立後沒放進頁面就直接 a.click() 的連結（常見寫法）
  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.isConnected && handleAnchor(this)) return;
    return origClick.call(this);
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => void load());
  else void load();
})();
