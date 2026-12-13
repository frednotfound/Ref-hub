export type RefType = 'journal' | 'website' | 'thesis' | 'book';
export type Lang = 'zh' | 'en';
export type ReadStatus = 'unread' | 'reading' | 'cited';

export interface Author {
  family: string;
  given: string;
}

export interface Quote {
  id: string;
  text: string;
  note?: string;
  page?: number;
  createdAt: string;
}

/** 存在使用者 Google Drive 應用程式資料夾的附件（只存中繼資料，檔案本身在雲端） */
export interface Attachment {
  /** Google Drive 檔案 id */
  id: string;
  name: string;
  size: number;
  mimeType: string;
  uploadedAt: string;
}

/** 存在 Google Drive 的 PDF 副本（只同步中繼資料；檔案在需要時才下載） */
export interface CloudPdf {
  fileId: string;
  thumbId?: string;
  size: number;
  /** 對應 Reference.pdfUpdatedAt：雲端副本是哪個版本 */
  updatedAt: string;
}

/**
 * paper-digest 產生的中文摘要 PDF（附屬於原文獻，不取代原始 PDF）。
 * 只同步中繼資料；檔案本身存在本機 IndexedDB 的 digests，並可上傳 Google Drive。
 */
export interface DigestInfo {
  name: string;
  size: number;
  /** 摘要 PDF metadata 中記錄的原文 DOI */
  doi?: string;
  /** 本機摘要的版本時間（重新匯入時更新） */
  updatedAt: string;
  /** Google Drive 上的摘要副本 */
  cloud?: { fileId: string; size: number; updatedAt: string };
}

export type TagColor = 'slate' | 'blue' | 'teal' | 'green' | 'amber' | 'orange' | 'red' | 'pink' | 'purple';

/** 標籤顏色表（跨裝置同步；updatedAt 用來決定哪一邊較新） */
export interface TagColorMap {
  colors: Record<string, TagColor>;
  updatedAt: string;
}

export interface Project {
  id: string;
  name: string;
  description?: string;
  /** 文獻比較矩陣的自訂欄位（未設定時使用預設欄位） */
  matrixFields?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Reference {
  id: string;
  projectIds: string[];
  type: RefType;
  language: Lang;
  title: string;
  authors: Author[];
  /** 出版年（未知時為空字串） */
  year: string;
  journal?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  doi?: string;
  url?: string;
  /** YYYY-MM-DD */
  accessDate?: string;
  siteName?: string;
  publisher?: string;
  /** 摘要 */
  abstract?: string;
  /** 網頁發布日期 YYYY-MM-DD（APA 網頁格式用，可留空） */
  publishedDate?: string;
  /** 學位論文類型（APA 學位論文格式用） */
  thesisType?: 'master' | 'doctoral';
  status: ReadStatus;
  tags: string[];
  quotes: Quote[];
  matrix: Record<string, string>;
  notes: string;
  snapshotText?: string;
  /** Google Drive 附件 */
  attachments?: Attachment[];
  /** 本機 PDF 的版本時間（匯入或經 PDF-editor 修改時更新） */
  pdfUpdatedAt?: string;
  /** Google Drive 上的 PDF 副本 */
  cloudPdf?: CloudPdf;
  /** paper-digest 中文摘要 PDF（附屬檔） */
  digest?: DigestInfo;
  /** 摘要被移除的時間：讓其他裝置知道要刪掉本機的摘要檔（而不是同步落差造成的欄位遺失） */
  digestRemovedAt?: string;
  hasPdf: boolean;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PdfRecord {
  id: string;
  blob: Blob;
  size: number;
  name?: string;
  /** pdf.js 萃取的全文（只存本機，供搜尋使用，不同步） */
  text?: string;
  updatedAt: string;
}

/** 摘要 PDF 本體（只存本機；id = 文獻 id） */
export interface DigestRecord {
  id: string;
  blob: Blob;
  size: number;
  name?: string;
  /** 摘要全文（供搜尋，不同步） */
  text?: string;
  updatedAt: string;
}

/** PDF 第 1 頁縮圖（側邊預覽用，只存本機） */
export interface ThumbRecord {
  id: string;
  blob: Blob;
  width: number;
  updatedAt: string;
}

/** 永久刪除的墓碑紀錄，讓跨裝置同步知道某筆資料已被刪除 */
export interface Tombstone {
  id: string;
  kind: 'project' | 'reference';
  at: string;
}

export interface LibraryFile {
  app: 'litlib';
  version: 1;
  exportedAt: string;
  projects: Project[];
  references: Reference[];
  purged?: Tombstone[];
  tagColors?: TagColorMap;
}

/** 新增文獻時的草稿（由 DOI／網址／PDF／小工具解析而來） */
export type RefDraft = Partial<
  Pick<
    Reference,
    | 'type'
    | 'language'
    | 'title'
    | 'authors'
    | 'year'
    | 'journal'
    | 'volume'
    | 'issue'
    | 'pages'
    | 'doi'
    | 'url'
    | 'accessDate'
    | 'siteName'
    | 'publisher'
    | 'publishedDate'
    | 'thesisType'
    | 'snapshotText'
    | 'abstract'
    | 'tags'
  >
>;

/** 瀏覽器擴充功能透過 ?clip= 傳來的資料 */
export interface ClipPayload {
  v: 1;
  title: string;
  url: string;
  doi?: string;
  authors?: string[];
  date?: string;
  siteName?: string;
  journal?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  publisher?: string;
  lang?: string;
  text?: string;
  abstract?: string;
  project?: string;
}

export type View =
  | { kind: 'lobby' }
  | { kind: 'all' }
  | { kind: 'trash' }
  | { kind: 'project'; id: string }
  | { kind: 'ref'; id: string };

export interface ReaderTab {
  refId: string;
  /** 從哪個專案開啟（決定矩陣欄位與返回位置） */
  projectId: string | null;
  scrollTop: number;
  page: number;
}
