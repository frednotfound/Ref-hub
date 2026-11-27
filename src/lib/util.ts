import type { Author, Lang } from '../types';

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const nowIso = (): string => new Date().toISOString();

export function todayYmd(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

const CJK_RE = /[㐀-䶿一-鿿豈-﫿぀-ヿ가-힯]/;
const CJK_RE_G = /[㐀-䶿一-鿿豈-﫿぀-ヿ가-힯]/g;

export const hasCJK = (s: string): boolean => CJK_RE.test(s);

/** 依標題（與作者）判斷中文或英文文獻 */
export function detectLang(...samples: Array<string | undefined>): Lang {
  const text = samples.filter(Boolean).join(' ');
  if (!text) return 'en';
  const cjk = (text.match(CJK_RE_G) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  return cjk > 0 && cjk * 2 >= latin * 0.5 ? 'zh' : 'en';
}

/** 去重用的標準化標題：全形轉半形、小寫、去除標點與空白 */
export function normalizeTitle(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

export function normalizeDoi(s: string | undefined): string {
  if (!s) return '';
  return s
    .trim()
    .replace(/^(?:https?:\/\/)?(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .toLowerCase();
}

const DOI_RE = /\b(10\.\d{4,9}\/[^\s"'<>，。；、）」]+)/i;

export function extractDoi(text: string): string | null {
  const m = DOI_RE.exec(text);
  if (!m) return null;
  let doi = m[1];
  // 去除尾端常見標點與未成對括號
  doi = doi.replace(/[.,;:]+$/, '');
  while (/[)\]]$/.test(doi)) {
    const open = (doi.match(/[([]/g) || []).length;
    const close = (doi.match(/[)\]]/g) || []).length;
    if (close > open) doi = doi.slice(0, -1);
    else break;
  }
  doi = doi.replace(/(?:\/(?:full|abstract|pdf|epdf|html))+$/i, '');
  return doi;
}

export function isUrl(s: string): boolean {
  return /^https?:\/\/\S+$/i.test(s.trim());
}

export function stripTags(s: string): string {
  return decodeEntities(s.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
}

export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  if (typeof document === 'undefined') return s;
  const t = document.createElement('textarea');
  t.innerHTML = s;
  return t.value;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.round(diff / 60000);
  if (min < 1) return '剛剛';
  if (min < 60) return `${min} 分鐘前`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} 小時前`;
  const day = Math.round(hr / 24);
  if (day < 30) return `${day} 天前`;
  return new Date(iso).toLocaleDateString('zh-TW');
}

/** 複姓清單（中文作者姓名拆解用） */
const COMPOUND_SURNAMES = [
  '歐陽', '司馬', '諸葛', '上官', '司徒', '東方', '皇甫', '尉遲', '公孫', '慕容', '令狐', '長孫',
  '宇文', '夏侯', '軒轅', '端木', '張簡', '范姜', '張廖',
];

/** 將單一字串姓名轉為 {family, given} */
export function parseAuthorName(raw: string): Author {
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name) return { family: '', given: '' };
  if (hasCJK(name) && !/[A-Za-z]/.test(name)) {
    const compact = name.replace(/\s/g, '');
    const compound = COMPOUND_SURNAMES.find((s) => compact.startsWith(s) && compact.length > 2);
    if (compound) return { family: compound, given: compact.slice(compound.length) };
    return { family: compact.slice(0, 1), given: compact.slice(1) };
  }
  if (name.includes(',')) {
    const [family, ...rest] = name.split(',');
    return { family: family.trim(), given: rest.join(',').trim() };
  }
  const parts = name.split(' ');
  if (parts.length === 1) return { family: parts[0], given: '' };
  // 處理 van / de / von 等姓氏前綴
  const particles = new Set(['van', 'von', 'de', 'der', 'den', 'da', 'di', 'del', 'la', 'le', 'du', 'dos']);
  let i = parts.length - 1;
  while (i > 1 && particles.has(parts[i - 1].toLowerCase())) i--;
  return { family: parts.slice(i).join(' '), given: parts.slice(0, i).join(' ') };
}

export function authorFullName(a: Author, lang: Lang): string {
  if (lang === 'zh' && (hasCJK(a.family) || hasCJK(a.given))) return `${a.family}${a.given}`;
  return [a.given, a.family].filter(Boolean).join(' ');
}

export function authorsLine(authors: Author[], lang: Lang, max = 3): string {
  if (!authors.length) return '';
  const names = authors.slice(0, max).map((a) => authorFullName(a, lang));
  const more = authors.length > max ? (lang === 'zh' ? ' 等' : ' et al.') : '';
  return names.join(lang === 'zh' ? '、' : ', ') + more;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** 從 YYYY-MM-DD / YYYY 等字串取出年份 */
export function yearFrom(s: string | undefined): string {
  if (!s) return '';
  const m = /(\d{4})/.exec(s);
  return m ? m[1] : '';
}

export function ymdFrom(s: string | undefined): string {
  if (!s) return '';
  const m = /(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime()) && /\d{4}/.test(s) && /[-/年]\d{1,2}/.test(s)) {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  return '';
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function safeFilename(s: string, fallback = 'document'): string {
  const cleaned = s.replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').trim().slice(0, 80);
  return cleaned || fallback;
}

export function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}
