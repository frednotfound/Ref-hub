/**
 * 輕量 APA 第七版引擎（確定性規則，零依賴）
 * - 中文：全形標點、作者以「、」分隔、「等人」，依姓氏筆畫排序並排在前面
 * - 英文：半形標點、& 與 et al.，依姓氏 A–Z 排在後面
 */
import type { Author, Reference } from '../types';
import { hasCJK } from './util';

type Seg = { t: string; i?: boolean };

const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function segsToText(segs: Seg[]): string {
  return segs.map((s) => s.t).join('').replace(/\s+/g, ' ').trim();
}

function linkify(s: string): string {
  return escapeHtml(s).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>');
}

function segsToHtml(segs: Seg[]): string {
  return segs
    .filter((s) => s.t)
    .map((s) => (s.i ? `<i>${escapeHtml(s.t)}</i>` : linkify(s.t)))
    .join('');
}

const isZh = (r: Reference) => r.language === 'zh';

/** 以 en dash 表示頁碼範圍 */
const fmtPages = (p?: string) => (p ? p.replace(/\s*[-‐‑‒–—~～]\s*/g, '–') : '');

const endsWithPunct = (s: string) => /[.?!。？！]$/.test(s.trim());

function doiOrUrl(r: Reference): string {
  if (r.doi) return `https://doi.org/${r.doi}`;
  return r.url ?? '';
}

/* ----------------------------- 作者 ----------------------------- */

function initials(given: string): string {
  return given
    .split(/\s+/)
    .filter(Boolean)
    .map((part) =>
      part
        .split('-')
        .filter(Boolean)
        .map((p) => {
          const clean = p.replace(/\./g, '');
          if (!clean) return '';
          // 已經是縮寫（如 "J.R."）
          if (/^[A-Z]{2,3}$/.test(clean) && p.includes('.')) return clean.split('').map((c) => `${c}.`).join(' ');
          return `${clean[0].toUpperCase()}.`;
        })
        .join('-'),
    )
    .join(' ');
}

function enAuthor(a: Author): string {
  if (!a.given) return a.family;
  if (hasCJK(a.family + a.given)) return `${a.family}${a.given}`;
  return `${a.family}, ${initials(a.given)}`;
}

const zhAuthor = (a: Author): string =>
  hasCJK(a.family + a.given) ? `${a.family}${a.given}` : [a.given, a.family].filter(Boolean).join(' ');

function enAuthorList(authors: Author[]): string {
  const names = authors.map(enAuthor);
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]}, & ${names[1]}`;
  if (names.length <= 20) return `${names.slice(0, -1).join(', ')}, & ${names[names.length - 1]}`;
  return `${names.slice(0, 19).join(', ')}, . . . ${names[names.length - 1]}`;
}

function zhAuthorList(authors: Author[]): string {
  const names = authors.map(zhAuthor);
  if (names.length <= 20) return names.join('、');
  return `${names.slice(0, 19).join('、')}、……、${names[names.length - 1]}`;
}

/* ----------------------------- 日期 ----------------------------- */

function enDate(r: Reference): string {
  if (r.type === 'website' && r.publishedDate) {
    const [y, m, d] = r.publishedDate.split('-').map(Number);
    if (y && m && d) return `${y}, ${EN_MONTHS[m - 1]} ${d}`;
  }
  return r.year || 'n.d.';
}

function zhDate(r: Reference): string {
  if (r.type === 'website' && r.publishedDate) {
    const [y, m, d] = r.publishedDate.split('-').map(Number);
    if (y && m && d) return `${y}年${m}月${d}日`;
  }
  return r.year || '無日期';
}

function enLongDate(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return y && m && d ? `${EN_MONTHS[m - 1]} ${d}, ${y}` : ymd;
}

function zhLongDate(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return y && m && d ? `${y}年${m}月${d}日` : ymd;
}

/* ----------------------------- 參考文獻條目 ----------------------------- */

function englishEntry(r: Reference): Seg[] {
  const authors = enAuthorList(r.authors);
  const date = enDate(r);
  const title = r.title.trim();
  const titleEnd = endsWithPunct(title) ? '' : '.';
  const link = doiOrUrl(r);
  const segs: Seg[] = [];

  const lead = (italicTitle: boolean, bracket = '') => {
    if (authors) {
      segs.push({ t: `${authors}${authors.endsWith('.') ? '' : '.'} (${date}). ` });
      segs.push({ t: title, i: italicTitle });
      if (bracket) segs.push({ t: ` ${bracket}` });
      segs.push({ t: `${bracket ? '.' : titleEnd} ` });
    } else {
      // 無作者：標題移到作者位置
      segs.push({ t: title, i: italicTitle });
      if (bracket) segs.push({ t: ` ${bracket}` });
      segs.push({ t: `${bracket ? '.' : titleEnd} (${date}). ` });
    }
  };

  switch (r.type) {
    case 'journal': {
      lead(false);
      if (r.journal) {
        segs.push({ t: r.journal, i: true });
        if (r.volume) {
          segs.push({ t: ', ' });
          segs.push({ t: r.volume, i: true });
          if (r.issue) segs.push({ t: `(${r.issue})` });
        } else if (r.issue) {
          segs.push({ t: `, (${r.issue})` });
        }
        if (r.pages) segs.push({ t: `, ${fmtPages(r.pages)}` });
        segs.push({ t: '. ' });
      }
      if (link) segs.push({ t: link });
      break;
    }
    case 'book': {
      lead(true);
      if (r.publisher && r.publisher !== authors) segs.push({ t: `${r.publisher}. ` });
      if (link) segs.push({ t: link });
      break;
    }
    case 'thesis': {
      const kind = r.thesisType === 'doctoral' ? 'Doctoral dissertation' : "Master's thesis";
      lead(true, `[${kind}${r.publisher ? `, ${r.publisher}` : ''}]`);
      if (link) segs.push({ t: link });
      break;
    }
    case 'website': {
      lead(true);
      const site = r.siteName && r.siteName !== authors ? r.siteName : '';
      if (site) segs.push({ t: `${site}. ` });
      if (link) {
        if (!r.year && !r.publishedDate && r.accessDate) segs.push({ t: `Retrieved ${enLongDate(r.accessDate)}, from ${link}` });
        else segs.push({ t: link });
      }
      break;
    }
  }
  return segs;
}

function chineseEntry(r: Reference): Seg[] {
  const authors = zhAuthorList(r.authors);
  const date = zhDate(r);
  const title = r.title.trim().replace(/[。.]$/, '');
  const link = doiOrUrl(r);
  const segs: Seg[] = [];

  const lead = (italicTitle: boolean, bracket = '') => {
    if (authors) {
      segs.push({ t: `${authors}（${date}）。` });
      segs.push({ t: title, i: italicTitle });
      segs.push({ t: `${bracket}。` });
    } else {
      segs.push({ t: title, i: italicTitle });
      segs.push({ t: `${bracket}（${date}）。` });
    }
  };

  switch (r.type) {
    case 'journal': {
      lead(false);
      if (r.journal) {
        segs.push({ t: r.journal, i: true });
        if (r.volume) {
          segs.push({ t: '，' });
          segs.push({ t: r.volume, i: true });
          if (r.issue) segs.push({ t: `（${r.issue}）` });
        } else if (r.issue) {
          segs.push({ t: `，（${r.issue}）` });
        }
        if (r.pages) segs.push({ t: `，${fmtPages(r.pages)}` });
        segs.push({ t: '。' });
      }
      if (link) segs.push({ t: link });
      break;
    }
    case 'book': {
      lead(true);
      if (r.publisher && r.publisher !== authors) segs.push({ t: `${r.publisher}。` });
      if (link) segs.push({ t: link });
      break;
    }
    case 'thesis': {
      const kind = r.thesisType === 'doctoral' ? '博士論文' : '碩士論文';
      lead(true, `〔${kind}${r.publisher ? `，${r.publisher}` : ''}〕`);
      if (link) segs.push({ t: link });
      break;
    }
    case 'website': {
      lead(true);
      const site = r.siteName && r.siteName !== authors ? r.siteName : '';
      if (site) segs.push({ t: `${site}。` });
      if (link) {
        if (!r.year && !r.publishedDate && r.accessDate) segs.push({ t: `檢索日期：${zhLongDate(r.accessDate)}，取自 ${link}` });
        else segs.push({ t: link });
      }
      break;
    }
  }
  return segs;
}

export interface Formatted {
  text: string;
  html: string;
}

const PARA_STYLE =
  "margin:0 0 0 0.5in;text-indent:-0.5in;line-height:2;font-family:'Times New Roman','新細明體',PMingLiU,serif;font-size:12pt;";

export function formatReference(r: Reference): Formatted {
  const segs = isZh(r) ? chineseEntry(r) : englishEntry(r);
  return { text: segsToText(segs), html: segsToHtml(segs).replace(/\s+/g, ' ').trim() };
}

/* ----------------------------- 排序與清單 ----------------------------- */

let strokeCollator: Intl.Collator | null = null;
function zhCollator(): Intl.Collator {
  if (!strokeCollator) {
    try {
      strokeCollator = new Intl.Collator('zh-Hant-TW-u-co-stroke');
    } catch {
      strokeCollator = new Intl.Collator('zh-Hant-TW');
    }
  }
  return strokeCollator;
}
const enCollator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

function sortKey(r: Reference): string {
  if (r.authors.length) return r.authors.map((a) => (isZh(r) ? zhAuthor(a) : `${a.family} ${a.given}`)).join(' ');
  return r.title.replace(/^(the|a|an)\s+/i, '');
}

export function sortForBibliography(refs: Reference[]): Reference[] {
  const zh = refs.filter(isZh);
  const en = refs.filter((r) => !isZh(r));
  const zc = zhCollator();
  zh.sort((a, b) => zc.compare(sortKey(a), sortKey(b)) || (a.year || '').localeCompare(b.year || ''));
  en.sort((a, b) => enCollator.compare(sortKey(a), sortKey(b)) || (a.year || '').localeCompare(b.year || ''));
  return [...zh, ...en];
}

export function bibliography(refs: Reference[]): Formatted {
  const sorted = sortForBibliography(refs);
  const items = sorted.map(formatReference);
  return {
    text: items.map((i) => i.text).join('\n'),
    html: items.map((i) => `<p style="${PARA_STYLE}">${i.html}</p>`).join('\n'),
  };
}

/* ----------------------------- 文內引用 ----------------------------- */

function shortTitle(r: Reference): string {
  const t = r.title.trim();
  if (isZh(r)) return t.length > 12 ? `${t.slice(0, 12)}…` : t;
  const words = t.split(/\s+/);
  return words.length > 4 ? `${words.slice(0, 4).join(' ')}…` : t;
}

const enFamily = (a: Author) => a.family || a.given;
const zhFamily = (a: Author) => zhAuthor(a);

/** 括弧引用：(Smith & Jones, 2020)／（王小明、李大華，2020） */
export function citeParenthetical(r: Reference): string {
  const a = r.authors;
  if (isZh(r)) {
    const y = r.year || '無日期';
    const who = !a.length ? `〈${shortTitle(r)}〉` : a.length === 1 ? zhFamily(a[0]) : a.length === 2 ? `${zhFamily(a[0])}、${zhFamily(a[1])}` : `${zhFamily(a[0])}等人`;
    return `（${who}，${y}）`;
  }
  const y = r.year || 'n.d.';
  const who = !a.length ? `"${shortTitle(r)}"` : a.length === 1 ? enFamily(a[0]) : a.length === 2 ? `${enFamily(a[0])} & ${enFamily(a[1])}` : `${enFamily(a[0])} et al.`;
  return `(${who}, ${y})`;
}

/** 敘述引用：Smith and Jones (2020)／王小明與李大華（2020） */
export function citeNarrative(r: Reference): string {
  const a = r.authors;
  if (isZh(r)) {
    const y = r.year || '無日期';
    const who = !a.length ? `〈${shortTitle(r)}〉` : a.length === 1 ? zhFamily(a[0]) : a.length === 2 ? `${zhFamily(a[0])}與${zhFamily(a[1])}` : `${zhFamily(a[0])}等人`;
    return `${who}（${y}）`;
  }
  const y = r.year || 'n.d.';
  const who = !a.length ? `"${shortTitle(r)}"` : a.length === 1 ? enFamily(a[0]) : a.length === 2 ? `${enFamily(a[0])} and ${enFamily(a[1])}` : `${enFamily(a[0])} et al.`;
  return `${who} (${y})`;
}

/** Markdown 等場合使用的簡短作者年份：Smith et al. (2020) */
export function shortAuthorYear(r: Reference): string {
  const a = r.authors;
  if (isZh(r)) {
    const who = !a.length ? r.siteName || '' : a.length <= 2 ? a.map(zhFamily).join('、') : `${zhFamily(a[0])}等人`;
    return `${who ? `${who} ` : ''}(${r.year || '無日期'})`;
  }
  const who = !a.length ? r.siteName || '' : a.length === 1 ? enFamily(a[0]) : a.length === 2 ? `${enFamily(a[0])} & ${enFamily(a[1])}` : `${enFamily(a[0])} et al.`;
  return `${who ? `${who} ` : ''}(${r.year || 'n.d.'})`;
}
