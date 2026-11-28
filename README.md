# Ref-Desk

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
│  ├─ bridge.js                   # 在 Ref-Desk 網站上回報「已安裝」並取得專案清單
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

## PDF-editor 串接（不需修改 PDF-editor）

Ref-Desk 與 PDF-editor 同在 `https://frednotfound.github.io` 之下（同源），由 Ref-Desk 開啟的分頁可以直接操作：

- 按「裁切／編輯 PDF」→ 新分頁開啟 PDF-editor，並呼叫它的 `addFiles()` **自動帶入**這篇 PDF
- 在 PDF-editor 按「匯出 PDF」→ Ref-Desk 接管它的 `saveBlob()`，PDF **直接傳回 Ref-Desk**（不會下載到電腦），閱讀器、縮圖、全文搜尋立即更新；ZIP、圖片等其他匯出維持原本的下載
- PDF-editor 底部會多一條 Ref-Desk 提示列：可勾選「同時下載到電腦」，或按「回到 Ref-Desk」關閉分頁

PDF-editor 若之後把 `addFiles` / `saveBlob` 改名，或改用自訂網域導致不同源，Ref-Desk 會改走備援方式：
在 PDF-editor 安裝 `pdf-editor-addon/litlib-bridge.js`（放在 `index.html` 旁，並在 `</body>` 前加 `<script src="./litlib-bridge.js"></script>`）。

## PDF 雲端同步（選配，需登入 Google）

在「儲存空間管理」開啟 **PDF 上傳雲端** 後，這台裝置的 PDF 與第 1 頁縮圖會在背景上傳到你 Google Drive 的應用程式資料夾。

- 其他裝置（含手機）先顯示雲端縮圖，**點了才下載**完整 PDF，下載後存在本機
- PDF-editor 修改過的 PDF 會覆蓋雲端同一個檔案；其他裝置開啟時會提示「雲端有較新版本」
- 本機版本較舊時不會上傳，避免覆蓋雲端的新版本
- 永久刪除文獻時一併刪除雲端 PDF；「移除這台裝置上的 PDF」只刪本機，雲端副本保留
- 開關只控制「這台裝置要不要上傳」，任何登入同帳號的裝置都能下載

## 網址解析

- DOI、含 DOI 的出版社網址 → Crossref（摘要再由 OpenAlex／Europe PMC 補抓）
- PubMed Central（`pmc.ncbi.nlm.nih.gov/articles/PMC…`）、PubMed（`pubmed.ncbi.nlm.nih.gov/…`）或直接貼 `PMC3546345`
  → NIH PMC ID Converter 取得 DOI → Crossref；未收錄於 PMC 的文章改用 E-utilities。原始網址保留在「網址」欄位

## 附件與標籤

- **附件**：登入 Google 後，可在文獻資訊欄上傳任何檔案（補充資料、圖表、投影片…，單檔 100 MB 以內）。
  檔案存在你自己 Google Drive 的應用程式資料夾（與同步使用同一個 `drive.appdata` 權限，不需重新設定），
  在 Drive 網頁上看不到，但在任何登入同帳號的裝置都能從 Ref-Desk 開啟或下載。永久刪除文獻時會一併刪除附件。
- **標籤**：9 種低飽和顏色，顏色會跨裝置同步。搜尋 `#標籤名` 只找有該標籤的文獻；點卡片上的標籤也會直接搜尋。

## 瀏覽器擴充功能

1. 打開 `chrome://extensions`（Edge：`edge://extensions`）
2. 開啟「開發人員模式」
3. 「載入未封裝項目」→ 選擇 `extension` 資料夾

先開啟一次 Ref-Desk 網站，小工具就會記住網址並取得專案清單。之後在任何網頁按小工具圖示 → 選專案 → 存入。資料以 `deflate-raw` 壓縮並 base64url 編碼後放在 `?clip=` 參數，網站入庫後立即清除網址列參數。

> 如果你的 GitHub Pages 使用自訂網域，請修改 `extension/manifest.json` 的 `matches` 與 `src/lib/bridge.ts` 的來源常數。

## 已知限制

- **網址擷取**：多數網站禁止跨站讀取（CORS），直接貼網址時只能建立基本資料（含 DOI 的學術網址與 PubMed 例外，會改走 DOI 查詢）。完整擷取請用擴充功能；或在「設定」填入自架的 CORS 代理。
- **APA 標題大小寫**：英文文章標題維持原樣，不自動轉成 sentence case（避免破壞專有名詞），請視需要手動調整。
- **PDF 不同步**：跨裝置只同步書目與筆記；手機上看得到「PDF（其他裝置）」標記，可重新附加。
- **pdf.js 版本**：使用 `pdfjs-dist` 6.x，需要較新的瀏覽器（Chrome／Edge／Safari 近兩年版本）。
