# LitLib 文獻庫

輕量級個人書目與文獻管理網頁。純前端（React 18 + TypeScript + Vite + Tailwind CSS），部署在 GitHub Pages，**零後端、零 AI、資料只存在你的瀏覽器**。

- DOI／網址／PDF 三合一智慧新增 + 自動去重
- 中英文布林搜尋（`AND`/`且`/空白、`OR`/`或`/`|`、`NOT`/`排除`/`-`），中文跨字順序模糊比對、英文拼字容錯，涵蓋 PDF 全文
- 左右分欄 PDF 閱讀器：反白 → 存為引用句；自動儲存筆記；可自訂欄位的文獻比較矩陣
- 一鍵產出資料來源：純網址、APA 第七版（中文筆畫在前／英文 A–Z 在後，複製時保留斜體與懸掛縮排）、Markdown
- Zotero 式垃圾桶、多專案共用文獻池（PDF 只存一份）
- 選配 Google Drive `appDataFolder` 跨裝置同步（不同步 PDF），手機自動切換唯讀查詢介面
- 與同網域的 [PDF-editor](https://frednotfound.github.io/PDF-editor/) 雙向串接
- Chrome／Edge 擴充功能一鍵擷取網頁入庫

## 資料夾結構

```
litlib/
├─ .github/workflows/deploy.yml   # 推送到 main 自動建置並部署到 GitHub Pages
├─ extension/                     # Manifest V3 瀏覽器擴充功能
│  ├─ manifest.json
│  ├─ popup.html / popup.js       # 擷取目前分頁 → ?clip= 交給網站
│  ├─ bridge.js                   # 在 LitLib 網站上回報「已安裝」並取得專案清單
│  └─ icons/
├─ public/                        # 圖示（PWA manifest 與 sw.js 由 vite.config.ts 於建置時產生）
├─ src/
│  ├─ main.tsx / App.tsx          # 進入點、版面、快捷鍵、拖放、?clip= 處理
│  ├─ index.css                   # Tailwind v4 + 設計 token + 語意化元件 class
│  ├─ types.ts / hooks.ts / useSearch.ts
│  ├─ lib/
│  │  ├─ db.ts          # IndexedDB（litlib_db：projects / references / pdfBlobs）
│  │  ├─ search.ts      # 布林語法解析器、中文模糊比對、高亮
│  │  ├─ apa.ts         # APA 7 引擎（中英文、文內引用）
│  │  ├─ exporters.ts   # 純網址 / 標題：網址 / Markdown
│  │  ├─ crossref.ts    # Crossref + doi.org 備援、PubMed → DOI
│  │  ├─ webmeta.ts     # 網頁 meta 擷取
│  │  ├─ pdf.ts         # pdf.js 動態載入、全文萃取
│  │  ├─ drive.ts       # Google Identity Services + Drive appDataFolder
│  │  ├─ merge.ts       # 同步／匯入的逐筆合併與墓碑
│  │  ├─ bridge.ts      # PDF-editor 橋接（shared_pdf_bridge）
│  │  ├─ clip.ts        # 解碼擴充功能資料
│  │  └─ clipboard.ts / settings.ts / sw-register.ts / util.ts
│  ├─ store/            # library（樂觀更新）、sync、adder（新增 + 去重）、toast
│  └─ components/       # Lobby、ProjectView、ReaderView、PdfViewer、SidePanel、SourcesDialog…
├─ index.html
├─ package.json
├─ tsconfig.json
└─ vite.config.ts       # base: './'、PWA（manifest + service worker）、chunk 分割
```

## 本機開發

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # 型別檢查 + 建置到 dist/
```

## 部署到 GitHub Pages

1. 建立 repo（例如 `litlib`），把整個資料夾推到 `main`。
2. repo → **Settings → Pages → Build and deployment → Source** 選 **GitHub Actions**。
3. 之後每次 push 都會自動建置；網址為 `https://frednotfound.github.io/<repo 名稱>/`。
   `vite.config.ts` 使用相對路徑 `base: './'`，repo 名稱不必寫死。
4. 工作流程也會把 `extension/` 打包成 `litlib-extension.zip` 放在網站根目錄，網站內的「安裝瀏覽器小工具」可直接下載。

## 啟用 Google 雲端同步（選配）

1. 到 [Google Cloud Console](https://console.cloud.google.com/) 建立專案，啟用 **Google Drive API**。
2. 「OAuth 同意畫面」設定為外部、加入 `.../auth/drive.appdata` 範圍，並把自己加為測試使用者。
3. 「憑證 → 建立 OAuth 用戶端 ID → 網頁應用程式」，**已授權的 JavaScript 來源**填 `https://frednotfound.github.io`（本機測試可加 `http://localhost:5173`）。
4. 兩種方式擇一提供 Client ID：
   - repo → Settings → Secrets and variables → Actions 新增 `VITE_GOOGLE_CLIENT_ID`（建置時寫入）
   - 或在網站「設定」中直接貼上（只存在該瀏覽器）
5. 在電腦與手機分別用同一個 Google 帳號登入即可。存取權杖約 1 小時過期，過期後點一下雲朵圖示重新授權。

## PDF-editor 串接協定

LitLib 與 PDF-editor 同屬 `https://frednotfound.github.io` 來源，因此可共用 IndexedDB。點「裁切／編輯 PDF」時：

1. 開新分頁：`https://frednotfound.github.io/PDF-editor/?docId=<reference.id>&origin=litlib`
2. 把 PDF 寫入 IndexedDB `shared_pdf_bridge` → store `exchange` → key = `docId`，值為
   `{ docId, blob, name, origin: 'litlib', status: 'pending', updatedAt }`
3. 透過 `BroadcastChannel('shared_pdf_bridge')` 廣播 `{ type: 'PDF_READY', docId }`

PDF-editor 端需要加入的接收／回傳程式（範例）：

```js
const params = new URLSearchParams(location.search);
const docId = params.get('docId');
if (docId && params.get('origin') === 'litlib') {
  // 讀取：方式一，直接讀共享 IndexedDB
  const db = await new Promise((ok, err) => {
    const req = indexedDB.open('shared_pdf_bridge');
    req.onsuccess = () => ok(req.result);
    req.onerror = () => err(req.error);
  });
  const rec = await new Promise((ok) => {
    const r = db.transaction('exchange').objectStore('exchange').get(docId);
    r.onsuccess = () => ok(r.result);
  });
  if (rec) openPdf(rec.blob, rec.name);
  // 方式二（備援）：請 LitLib 用 postMessage 送過來
  window.opener?.postMessage({ type: 'PDF_EDITOR_READY', docId }, 'https://frednotfound.github.io');
  window.addEventListener('message', (e) => {
    if (e.origin === 'https://frednotfound.github.io' && e.data?.type === 'LITLIB_PDF') openPdf(e.data.blob, e.data.name);
  });
}

// 編輯完成後回傳（任選其一或全部）
function sendBack(editedBlob) {
  window.opener?.postMessage({ type: 'PDF_EDITED', docId, blob: editedBlob }, 'https://frednotfound.github.io');
  new BroadcastChannel('shared_pdf_bridge').postMessage({ type: 'PDF_EDITED', docId, blob: editedBlob });
  // 或寫回 exchange：{ docId, blob, origin: 'pdf-editor', status: 'edited', updatedAt: Date.now() }
  // 再設定 localStorage.setItem('shared_pdf_bridge:edited', JSON.stringify({ docId, t: Date.now() }))
}
```

LitLib 收到後會更新 `pdfBlobs`、重新萃取全文並即時重新渲染閱讀器。

## 瀏覽器擴充功能

1. 打開 `chrome://extensions`（Edge：`edge://extensions`）
2. 開啟「開發人員模式」
3. 「載入未封裝項目」→ 選擇 `extension` 資料夾

先開啟一次 LitLib 網站，小工具就會記住網址並取得專案清單。之後在任何網頁按小工具圖示 → 選專案 → 存入。資料以 `deflate-raw` 壓縮並 base64url 編碼後放在 `?clip=` 參數，網站入庫後立即清除網址列參數。

> 如果你的 GitHub Pages 使用自訂網域，請修改 `extension/manifest.json` 的 `matches` 與 `src/lib/bridge.ts` 的來源常數。

## 已知限制

- **網址擷取**：多數網站禁止跨站讀取（CORS），直接貼網址時只能建立基本資料（含 DOI 的學術網址與 PubMed 例外，會改走 DOI 查詢）。完整擷取請用擴充功能；或在「設定」填入自架的 CORS 代理。
- **APA 標題大小寫**：英文文章標題維持原樣，不自動轉成 sentence case（避免破壞專有名詞），請視需要手動調整。
- **PDF 不同步**：跨裝置只同步書目與筆記；手機上看得到「PDF（其他裝置）」標記，可重新附加。
- **pdf.js 版本**：使用 `pdfjs-dist` 6.x，需要較新的瀏覽器（Chrome／Edge／Safari 近兩年版本）。
