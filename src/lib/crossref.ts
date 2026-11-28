import type { Author, RefDraft, RefType } from '../types';
import { detectLang, normalizeDoi, normalizeTitle, stripTags } from './util';

/** Crossref / CSL-JSON 共用欄位（Crossref 部分欄位為陣列） */
interface CslLike {
  title?: string | string[];
  'container-title'?: string | string[];
  'short-container-title'?: string | string[];
  author?: Array<{ family?: string; given?: string; name?: string; literal?: string }>;
  editor?: Array<{ family?: string; given?: string; name?: string; literal?: string }>;
  issued?: { 'date-parts'?: Array<Array<number | string | null>> };
  'published-print'?: { 'date-parts'?: Array<Array<number | string | null>> };
  'published-online'?: { 'date-parts'?: Array<Array<number | string | null>> };
  created?: { 'date-parts'?: Array<Array<number | string | null>> };
  volume?: string | number;
  issue?: string | number;
  page?: string;
  DOI?: string;
  URL?: string;
  publisher?: string;
  type?: string;
  language?: string;
  abstract?: string;
}

const first = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] ?? '' : v ?? '');

function mapType(t: string | undefined): RefType {
  switch (t) {
    case 'book':
    case 'monograph':
    case 'edited-book':
    case 'reference-book':
    case 'book-chapter':
    case 'chapter':
      return 'book';
    case 'dissertation':
    case 'thesis':
      return 'thesis';
    case 'webpage':
    case 'post-weblog':
    case 'post':
      return 'website';
    default:
      return 'journal';
  }
}

function dateParts(m: CslLike): number[] {
  const src = m['published-print'] ?? m['published-online'] ?? m.issued ?? m.created;
  const parts = src?.['date-parts']?.[0] ?? [];
  return parts.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0);
}

export function cslToDraft(m: CslLike): RefDraft {
  const authorsSrc = m.author?.length ? m.author : m.editor ?? [];
  const authors: Author[] = authorsSrc
    .map((a) => ({
      family: stripTags(a.family ?? a.name ?? a.literal ?? ''),
      given: stripTags(a.given ?? ''),
    }))
    .filter((a) => a.family || a.given);
  const title = stripTags(first(m.title));
  const journal = stripTags(first(m['container-title']));
  const dp = dateParts(m);
  const p = (n: number) => String(n).padStart(2, '0');
  const type = mapType(m.type);
  const draft: RefDraft = {
    type,
    title,
    authors,
    year: dp[0] ? String(dp[0]) : '',
    journal: journal || undefined,
    volume: m.volume != null ? String(m.volume) : undefined,
    issue: m.issue != null ? String(m.issue) : undefined,
    pages: m.page ? m.page.replace(/\s/g, '') : undefined,
    doi: m.DOI ? normalizeDoi(m.DOI) : undefined,
    url: m.URL,
    publisher: m.publisher ? stripTags(m.publisher) : undefined,
    publishedDate: dp.length === 3 ? `${dp[0]}-${p(dp[1])}-${p(dp[2])}` : undefined,
    abstract: m.abstract ? stripTags(m.abstract).replace(/^abstract[:\s]*/i, '') || undefined : undefined,
  };
  draft.language = m.language?.startsWith('zh') ? 'zh' : detectLang(title, authors.map((a) => a.family + a.given).join(''));
  return draft;
}

async function fetchJson<T>(url: string, init: RequestInit = {}, timeoutMs = 12000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 以 DOI 取得書目資料：先查 Crossref，失敗時以 doi.org content negotiation
 * （支援 DataCite、airiti 等非 Crossref 註冊機構）備援。
 */
export async function fetchDoi(rawDoi: string): Promise<RefDraft> {
  const doi = normalizeDoi(rawDoi);
  let draft: RefDraft;
  try {
    const data = await fetchJson<{ message: CslLike }>(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
    draft = { ...cslToDraft(data.message), doi };
  } catch (crossrefError) {
    try {
      const csl = await fetchJson<CslLike>(`https://doi.org/${encodeURI(doi)}`, {
        headers: { Accept: 'application/vnd.citationstyles.csl+json' },
      });
      draft = { ...cslToDraft(csl), doi };
    } catch {
      throw crossrefError instanceof Error ? crossrefError : new Error('DOI 查詢失敗');
    }
  }
  // Crossref 常沒有摘要：再向 OpenAlex／Europe PMC 補抓（失敗不影響建檔）
  if (!draft.abstract) draft.abstract = (await fetchAbstractByDoi(doi)) ?? undefined;
  return draft;
}

/* ------------------------------ 摘要補抓 ------------------------------ */

const cleanAbstract = (s: string) =>
  stripTags(s)
    .replace(/^\s*(abstract|summary|摘\s*要)\s*[:：.\-—]?\s*/i, '')
    .trim();

/** OpenAlex 以倒排索引儲存摘要，需還原成文字 */
function fromInvertedIndex(index: Record<string, number[]>): string {
  const words: string[] = [];
  for (const [word, positions] of Object.entries(index)) for (const p of positions) words[p] = word;
  return words.filter(Boolean).join(' ');
}

interface OpenAlexWork {
  title?: string;
  abstract_inverted_index?: Record<string, number[]> | null;
}

async function openAlexAbstract(doi: string): Promise<string | null> {
  const w = await fetchJson<OpenAlexWork>(`https://api.openalex.org/works/doi:${encodeURIComponent(doi)}`, {}, 8000);
  return w.abstract_inverted_index ? fromInvertedIndex(w.abstract_inverted_index) : null;
}

async function europePmcAbstract(doi: string): Promise<string | null> {
  type Res = { resultList?: { result?: Array<{ abstractText?: string }> } };
  const q = encodeURIComponent(`DOI:"${doi}"`);
  const data = await fetchJson<Res>(
    `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${q}&resultType=core&format=json&pageSize=1`,
    {},
    8000,
  );
  return data.resultList?.result?.[0]?.abstractText ?? null;
}

/** 依序嘗試 OpenAlex → Europe PMC，回傳第一個找到的摘要 */
export async function fetchAbstractByDoi(rawDoi: string): Promise<string | null> {
  const doi = normalizeDoi(rawDoi);
  for (const source of [openAlexAbstract, europePmcAbstract]) {
    try {
      const text = await source(doi);
      const clean = text ? cleanAbstract(text) : '';
      if (clean.length >= 40) return clean;
    } catch {
      /* 換下一個來源 */
    }
  }
  return null;
}

/** 沒有 DOI 時以標題搜尋 OpenAlex；標題必須完全相符才採用，避免抓錯 */
export async function fetchAbstractByTitle(title: string): Promise<{ abstract: string; doi?: string } | null> {
  if (title.trim().length < 12) return null;
  type Res = { results?: Array<OpenAlexWork & { doi?: string | null }> };
  try {
    const data = await fetchJson<Res>(
      `https://api.openalex.org/works?search=${encodeURIComponent(title)}&per-page=3&select=title,doi,abstract_inverted_index`,
      {},
      8000,
    );
    const target = normalizeTitle(title);
    const hit = data.results?.find((w) => w.title && normalizeTitle(w.title) === target && w.abstract_inverted_index);
    if (!hit?.abstract_inverted_index) return null;
    return { abstract: cleanAbstract(fromInvertedIndex(hit.abstract_inverted_index)), doi: hit.doi ? normalizeDoi(hit.doi) : undefined };
  } catch {
    return null;
  }
}

/** PubMed 文章網址 → DOI（NCBI E-utilities 支援 CORS） */
export async function pubmedToDoi(pmid: string): Promise<string | null> {
  type Summary = { result?: Record<string, { articleids?: Array<{ idtype: string; value: string }> }> };
  const data = await fetchJson<Summary>(
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=${encodeURIComponent(pmid)}`,
  );
  const ids = data.result?.[pmid]?.articleids ?? [];
  return ids.find((i) => i.idtype === 'doi')?.value ?? null;
}

/* ------------------------------ PubMed／PMC 網址 ------------------------------ */

const NCBI_TOOL = 'refdesk';
const NCBI_EMAIL = 'contact@example.com';

/** 從 PMC 或 PubMed 網址萃取 ID：PMC3546345／23312281 */
export function ncbiIdFromUrl(url: string): { kind: 'pmcid' | 'pmid'; id: string } | null {
  const pmc = /(?:pmc\.ncbi\.nlm\.nih\.gov|ncbi\.nlm\.nih\.gov\/pmc)\/articles\/(PMC\d+)/i.exec(url) ?? /\b(PMC\d{4,})\b/i.exec(url);
  if (pmc) return { kind: 'pmcid', id: pmc[1].toUpperCase() };
  const pm = /pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/.exec(url) ?? /ncbi\.nlm\.nih\.gov\/pubmed\/(\d+)/.exec(url);
  if (pm) return { kind: 'pmid', id: pm[1] };
  return null;
}

/** NIH 官方 PMC ID Converter（只收錄在 PMC 的文章會有結果） */
async function idconvToDoi(id: string): Promise<string | null> {
  type Res = { records?: Array<{ doi?: string; status?: string }> };
  const data = await fetchJson<Res>(
    `https://pmc.ncbi.nlm.nih.gov/tools/idconv/api/v1/articles/?ids=${encodeURIComponent(id)}&format=json&tool=${NCBI_TOOL}&email=${encodeURIComponent(NCBI_EMAIL)}`,
    {},
    10000,
  );
  return data.records?.[0]?.doi ?? null;
}

/** E-utilities 備援：PubMed 或 PMC 的 esummary 都帶有 DOI */
async function esummaryToDoi(kind: 'pmcid' | 'pmid', id: string): Promise<string | null> {
  if (kind === 'pmid') return pubmedToDoi(id);
  type Summary = { result?: Record<string, { articleids?: Array<{ idtype: string; value: string }> }> };
  const num = id.replace(/^PMC/i, '');
  const data = await fetchJson<Summary>(
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pmc&retmode=json&id=${encodeURIComponent(num)}`,
  );
  return data.result?.[num]?.articleids?.find((i) => i.idtype === 'doi')?.value ?? null;
}

export async function ncbiToDoi(kind: 'pmcid' | 'pmid', id: string): Promise<string | null> {
  try {
    const doi = await idconvToDoi(id);
    if (doi) return normalizeDoi(doi);
  } catch {
    /* 改用 E-utilities */
  }
  try {
    const doi = await esummaryToDoi(kind, id);
    return doi ? normalizeDoi(doi) : null;
  } catch {
    return null;
  }
}
