import Fuse from 'fuse.js';
import type { Reference } from '../types';
import { authorFullName, hasCJK } from './util';

/* ========================================================================== */
/*  搜尋語法解析器：AND / 且 / 空白、OR / 或 / |、NOT / 排除 / -、括號、"片語"   */
/* ========================================================================== */

export type QueryNode =
  | { kind: 'term'; value: string }
  | { kind: 'and'; items: QueryNode[] }
  | { kind: 'or'; items: QueryNode[] }
  | { kind: 'not'; item: QueryNode };

type Token = { t: 'term'; v: string } | { t: 'and' } | { t: 'or' } | { t: 'not' } | { t: 'lp' } | { t: 'rp' };

const AND_WORDS = new Set(['and', '且', '&&', '&', '＆']);
const OR_WORDS = new Set(['or', '或', '|', '||', '｜']);
const NOT_WORDS = new Set(['not', '排除', '非']);

export function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  const s = input.replace(/＃/g, '#').replace(/[（]/g, '(').replace(/[）]/g, ')').replace(/[“”「」『』]/g, '"');
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch) || ch === '　') {
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ t: 'lp' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ t: 'rp' });
      i++;
      continue;
    }
    if (ch === '|' || ch === '｜') {
      while (s[i] === '|' || s[i] === '｜') i++;
      tokens.push({ t: 'or' });
      continue;
    }
    let negate = false;
    if ((ch === '-' || ch === '－') && i + 1 < s.length && !/\s/.test(s[i + 1])) {
      negate = true;
      i++;
    }
    let word = '';
    if (s[i] === '"') {
      const end = s.indexOf('"', i + 1);
      word = end === -1 ? s.slice(i + 1) : s.slice(i + 1, end);
      i = end === -1 ? s.length : end + 1;
    } else {
      while (i < s.length && !/[\s　()|｜"]/.test(s[i])) word += s[i++];
    }
    if (!word) continue;
    const lower = word.toLowerCase();
    if (!negate && AND_WORDS.has(lower)) tokens.push({ t: 'and' });
    else if (!negate && OR_WORDS.has(lower)) tokens.push({ t: 'or' });
    else if (!negate && NOT_WORDS.has(lower)) tokens.push({ t: 'not' });
    else {
      if (negate) tokens.push({ t: 'not' });
      tokens.push({ t: 'term', v: word });
    }
  }
  return tokens;
}

/** 優先順序：NOT > AND > OR */
export function parseQuery(input: string): QueryNode | null {
  const tokens = tokenize(input);
  let pos = 0;
  const peek = () => tokens[pos];

  function parseOr(): QueryNode | null {
    const items: QueryNode[] = [];
    const firstNode = parseAnd();
    if (firstNode) items.push(firstNode);
    while (peek()?.t === 'or') {
      pos++;
      const n = parseAnd();
      if (n) items.push(n);
    }
    if (!items.length) return null;
    return items.length === 1 ? items[0] : { kind: 'or', items };
  }

  function parseAnd(): QueryNode | null {
    const items: QueryNode[] = [];
    while (pos < tokens.length) {
      const tk = peek();
      if (tk.t === 'or' || tk.t === 'rp') break;
      if (tk.t === 'and') {
        pos++;
        continue;
      }
      const n = parseUnary();
      if (n) items.push(n);
    }
    if (!items.length) return null;
    return items.length === 1 ? items[0] : { kind: 'and', items };
  }

  function parseUnary(): QueryNode | null {
    const tk = peek();
    if (!tk) return null;
    if (tk.t === 'not') {
      pos++;
      const n = parseUnary();
      return n ? { kind: 'not', item: n } : null;
    }
    if (tk.t === 'lp') {
      pos++;
      const n = parseOr();
      if (peek()?.t === 'rp') pos++;
      return n;
    }
    if (tk.t === 'term') {
      pos++;
      return { kind: 'term', value: tk.v };
    }
    pos++;
    return null;
  }

  const root = parseOr();
  // 忽略多餘的右括號後繼續解析
  while (pos < tokens.length) {
    pos++;
    const rest = parseOr();
    if (rest && root) return { kind: 'and', items: [root, rest] };
  }
  return root;
}

/** 取出需要高亮的正向關鍵字（排除 NOT 底下的詞） */
export function positiveTerms(node: QueryNode | null, negated = false, out: string[] = []): string[] {
  if (!node) return out;
  switch (node.kind) {
    case 'term':
      if (!negated) out.push(node.value);
      break;
    case 'not':
      positiveTerms(node.item, !negated, out);
      break;
    default:
      node.items.forEach((n) => positiveTerms(n, negated, out));
  }
  return out;
}

function allTerms(node: QueryNode, out: Set<string> = new Set()): Set<string> {
  if (node.kind === 'term') out.add(node.value);
  else if (node.kind === 'not') allTerms(node.item, out);
  else node.items.forEach((n) => allTerms(n, out));
  return out;
}

/* ========================================================================== */
/*  模糊比對                                                                     */
/* ========================================================================== */

/**
 * 中文「跨字順序模糊匹配」：查詢字依序出現在目標中，且整段跨度不超過 maxSpan。
 * 例：「微脂體包覆」可命中「微脂體藥物包覆技術」。回傳命中字元位置。
 */
export function fuzzyOrdered(hay: string, needle: string, maxSpan: number): number[] | null {
  const n = needle.length;
  if (!n) return null;
  let from = 0;
  while (from < hay.length) {
    const start = hay.indexOf(needle[0], from);
    if (start === -1) return null;
    const positions = [start];
    let j = 1;
    let k = start + 1;
    const limit = Math.min(hay.length, start + maxSpan);
    while (j < n && k < limit) {
      if (hay[k] === needle[j]) {
        positions.push(k);
        j++;
      }
      k++;
    }
    if (j === n) return positions;
    from = start + 1;
  }
  return null;
}

export const fuzzySpan = (len: number): number => Math.max(len * 2 + 2, len + 4);

function levenshtein(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    let rowMin = prev[0];
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
      rowMin = Math.min(rowMin, prev[j]);
    }
    if (rowMin > max) return max + 1;
  }
  return prev[b.length];
}

/** 計算文字中應高亮的區段 */
export function highlightRanges(text: string, terms: string[]): Array<[number, number]> {
  if (!text || !terms.length) return [];
  const lower = text.toLowerCase();
  const ranges: Array<[number, number]> = [];
  for (const raw of terms) {
    const t = raw.replace(/^[#＃]/, '').toLowerCase();
    if (!t) continue;
    let found = false;
    let idx = lower.indexOf(t);
    while (idx !== -1) {
      ranges.push([idx, idx + t.length]);
      found = true;
      idx = lower.indexOf(t, idx + t.length);
    }
    if (found) continue;
    if (hasCJK(t) && t.length >= 2) {
      const pos = fuzzyOrdered(lower, t, fuzzySpan(t.length));
      if (pos) pos.forEach((p) => ranges.push([p, p + 1]));
    } else if (t.length >= 4) {
      const max = Math.max(1, Math.floor(t.length / 4));
      const re = /[a-z0-9]+/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(lower))) {
        if (levenshtein(m[0], t, max) <= max) ranges.push([m.index, m.index + m[0].length]);
      }
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

/* ========================================================================== */
/*  索引與查詢                                                                   */
/* ========================================================================== */

interface SearchDoc {
  id: string;
  title: string;
  authors: string;
  meta: string;
  notes: string;
  quotes: string;
  abstract: string;
  /** 標籤（小寫），供 #標籤 精準搜尋 */
  tagsLc: string[];
  /** 全部小寫的短欄位合併字串 */
  shortLc: string;
  /** 全文（網頁快照 + PDF 萃取文字），小寫 */
  fullLc: string;
  fullRaw: string;
}

export interface SearchIndex {
  docs: SearchDoc[];
  byId: Map<string, SearchDoc>;
  fuse: Fuse<SearchDoc>;
}

export function buildIndex(refs: Reference[], pdfTexts: Map<string, string>, digestTexts?: Map<string, string>): SearchIndex {
  const docs: SearchDoc[] = refs.map((r) => {
    const authors = r.authors.map((a) => `${authorFullName(a, r.language)} ${a.family} ${a.given}`).join(' ; ');
    const meta = [r.journal, r.siteName, r.publisher, r.year, r.doi, r.url, r.tags.join(' ')].filter(Boolean).join(' ; ');
    const quotes = r.quotes.map((q) => `${q.text} ${q.note ?? ''}`).join(' ; ');
    // 含 paper-digest 中文摘要全文：中文關鍵字也能找到英文原文
    const fullRaw = [r.snapshotText ?? '', pdfTexts.get(r.id) ?? '', digestTexts?.get(r.id) ?? ''].join('\n');
    const doc: SearchDoc = {
      id: r.id,
      title: r.title,
      authors,
      meta,
      notes: r.notes,
      quotes,
      abstract: r.abstract ?? '',
      tagsLc: r.tags.map((t) => t.toLowerCase()),
      shortLc: [r.title, authors, meta, r.notes, quotes, r.abstract ?? ''].join(' \u0001 ').toLowerCase(),
      fullLc: fullRaw.toLowerCase(),
      fullRaw,
    };
    return doc;
  });
  const fuse = new Fuse(docs, {
    keys: [
      { name: 'title', weight: 3 },
      { name: 'authors', weight: 2 },
      { name: 'meta', weight: 1 },
      { name: 'quotes', weight: 1 },
      { name: 'notes', weight: 1 },
      { name: 'abstract', weight: 1 },
    ],
    threshold: 0.32,
    ignoreLocation: true,
    minMatchCharLength: 3,
    includeScore: false,
  });
  return { docs, byId: new Map(docs.map((d) => [d.id, d])), fuse };
}

function matchTerm(index: SearchIndex, raw: string): Set<string> {
  const t = raw.normalize('NFKC').toLowerCase();
  const hit = new Set<string>();
  if (!t) return hit;
  // #標籤：只比對標籤（完全相同或開頭相同）
  if (t.startsWith('#') && t.length > 1) {
    const tag = t.slice(1);
    for (const d of index.docs) if (d.tagsLc.some((x) => x === tag || x.startsWith(tag))) hit.add(d.id);
    return hit;
  }
  const cjk = hasCJK(t);
  const span = fuzzySpan(t.length);
  for (const d of index.docs) {
    if (d.shortLc.includes(t) || d.fullLc.includes(t)) {
      hit.add(d.id);
      continue;
    }
    if (cjk && t.length >= 2) {
      if (fuzzyOrdered(d.shortLc, t, span) || fuzzyOrdered(d.fullLc, t, Math.max(t.length + 2, Math.ceil(t.length * 1.6)))) {
        hit.add(d.id);
      }
    }
  }
  // 英文拼字容錯（只比對短欄位，避免長全文造成雜訊）
  if (!cjk && t.length >= 4) {
    for (const r of index.fuse.search(t)) hit.add(r.item.id);
  }
  return hit;
}

function evaluate(node: QueryNode, sets: Map<string, Set<string>>, universe: Set<string>): Set<string> {
  switch (node.kind) {
    case 'term':
      return sets.get(node.value) ?? new Set();
    case 'not': {
      const inner = evaluate(node.item, sets, universe);
      return new Set([...universe].filter((id) => !inner.has(id)));
    }
    case 'and': {
      const [head, ...rest] = node.items;
      let acc: Set<string> = head ? evaluate(head, sets, universe) : new Set<string>();
      for (const item of rest) {
        if (!acc.size) break;
        const s = evaluate(item, sets, universe);
        acc = new Set([...acc].filter((id) => s.has(id)));
      }
      return acc;
    }
    case 'or': {
      const acc = new Set<string>();
      for (const item of node.items) evaluate(item, sets, universe).forEach((id) => acc.add(id));
      return acc;
    }
  }
}

export interface SearchResult {
  ids: Set<string>;
  terms: string[];
  /** 命中位置不在標題時，提供上下文片段 */
  snippets: Map<string, { source: string; text: string }>;
}

export function runSearch(index: SearchIndex, query: string): SearchResult | null {
  const ast = parseQuery(query);
  if (!ast) return null;
  const sets = new Map<string, Set<string>>();
  for (const term of allTerms(ast)) sets.set(term, matchTerm(index, term));
  const universe = new Set(index.docs.map((d) => d.id));
  const ids = evaluate(ast, sets, universe);
  const terms = positiveTerms(ast);
  const snippets = new Map<string, { source: string; text: string }>();
  for (const id of ids) {
    const d = index.byId.get(id);
    if (!d) continue;
    const s = makeSnippet(d, terms);
    if (s) snippets.set(id, s);
  }
  return { ids, terms, snippets };
}

function makeSnippet(d: SearchDoc, allTerms: string[]): { source: string; text: string } | null {
  // #標籤 只比對標籤，不需要內文片段
  const terms = allTerms.filter((t) => !t.startsWith('#'));
  if (!terms.length) return null;
  const titleLc = `${d.title} ${d.authors}`.toLowerCase();
  if (terms.every((t) => titleLc.includes(t.toLowerCase()))) return null;
  const fields: Array<[string, string]> = [
    ['摘要', d.abstract],
    ['筆記', d.notes],
    ['引用句', d.quotes],
    ['全文', d.fullRaw],
  ];
  for (const [source, text] of fields) {
    if (!text) continue;
    const ranges = highlightRanges(text, terms);
    if (!ranges.length) continue;
    const [s, e] = ranges[0];
    const from = Math.max(0, s - 40);
    const to = Math.min(text.length, e + 60);
    const piece = (from > 0 ? '…' : '') + text.slice(from, to).replace(/\s+/g, ' ') + (to < text.length ? '…' : '');
    return { source, text: piece };
  }
  return null;
}
