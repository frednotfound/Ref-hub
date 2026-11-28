/**
 * pdf.js 延遲載入：只有在拖入 PDF 或開啟閱讀器時才下載（首頁不載入）。
 */
type PdfjsModule = typeof import('pdfjs-dist');

let pdfjsPromise: Promise<PdfjsModule> | null = null;

export function loadPdfjs(): Promise<PdfjsModule> {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
      .then(([lib, worker]) => {
        lib.GlobalWorkerOptions.workerSrc = worker.default;
        return lib;
      })
      .catch((err) => {
        pdfjsPromise = null;
        throw err;
      });
  }
  return pdfjsPromise;
}

export interface PdfExtraction {
  /** 全文（供搜尋） */
  text: string;
  /** 前兩頁文字（用來找 DOI） */
  head: string;
  /** PDF metadata 的標題 */
  title: string;
  author: string;
  numPages: number;
}

const MAX_TEXT = 1_500_000;

interface TextItemLike {
  str: string;
  hasEOL?: boolean;
}

export function joinTextItems(items: unknown[]): string {
  let out = '';
  for (const it of items) {
    if (it && typeof it === 'object' && 'str' in it) {
      const t = it as TextItemLike;
      out += t.str;
      if (t.hasEOL) out += '\n';
    }
  }
  return out;
}

export async function extractPdf(blob: Blob, onProgress?: (page: number, total: number) => void): Promise<PdfExtraction> {
  const lib = await loadPdfjs();
  const data = new Uint8Array(await blob.arrayBuffer());
  const task = lib.getDocument({ data });
  const doc = await task.promise;
  try {
    let text = '';
    let head = '';
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const pageText = joinTextItems(content.items);
      if (i <= 2) head += pageText + '\n';
      if (text.length < MAX_TEXT) text += pageText + '\n\f\n';
      page.cleanup();
      onProgress?.(i, doc.numPages);
    }
    let title = '';
    let author = '';
    try {
      const meta = await doc.getMetadata();
      const info = meta.info as { Title?: unknown; Author?: unknown };
      title = typeof info.Title === 'string' ? info.Title.trim() : '';
      author = typeof info.Author === 'string' ? info.Author.trim() : '';
    } catch {
      /* metadata 可有可無 */
    }
    return { text: text.slice(0, MAX_TEXT), head, title, author, numPages: doc.numPages };
  } finally {
    await task.destroy();
  }
}

/** 判斷 PDF metadata 的標題是否可信（排除 "Microsoft Word - xxx.docx" 等） */
export function plausibleTitle(t: string): boolean {
  if (!t || t.length < 6) return false;
  if (/^(microsoft word|untitled|document|slide|powerpoint)/i.test(t)) return false;
  if (/\.(docx?|pdf|tex|indd)$/i.test(t)) return false;
  return true;
}

/** 從 PDF 第一頁抓取最大字級的文字當標題（metadata 無標題時的備援） */
export function guessTitleFromHead(head: string): string {
  const lines = head
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 8 && l.length <= 200 && !/^(doi|https?:|www\.|vol|page|received|accepted|copyright|©)/i.test(l));
  return lines[0] ?? '';
}

/**
 * 從 PDF 文字找出摘要段落（中英文）：
 * 「Abstract／Summary／摘要」之後，到「Keywords／Introduction／關鍵詞／前言」等標題之前。
 */
export function extractAbstractFromText(text: string): string | null {
  const head = text.slice(0, 20000);
  const start = /(?:^|\n)\s*(?:a\s?b\s?s\s?t\s?r\s?a\s?c\s?t|summary|摘\s*要)\s*[:：.\-—]?\s*/i.exec(head);
  if (!start) return null;
  const rest = head.slice(start.index + start[0].length);
  const end = /\n\s*(?:key\s?words?|index terms|(?:\d\.?\s*|i\.\s*)?introduction|background\b|關\s*鍵\s*(?:詞|字)|前\s*言|緒\s*論|壹\s*、)/i.exec(rest);
  const body = (end ? rest.slice(0, end.index) : rest.slice(0, 2500))
    .replace(/([a-z])-\n([a-z])/g, '$1$2')
    .replace(/([\u3000-\u9fff])\n(?=[\u3000-\u9fff])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 4000);
  return body.length >= 80 ? body : null;
}
