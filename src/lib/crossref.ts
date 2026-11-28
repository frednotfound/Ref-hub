import type { Author, RefDraft, RefType } from '../types';
import { detectLang, normalizeDoi, stripTags } from './util';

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
  try {
    const data = await fetchJson<{ message: CslLike }>(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
    return { ...cslToDraft(data.message), doi };
  } catch (crossrefError) {
    try {
      const csl = await fetchJson<CslLike>(`https://doi.org/${encodeURI(doi)}`, {
        headers: { Accept: 'application/vnd.citationstyles.csl+json' },
      });
      return { ...cslToDraft(csl), doi };
    } catch {
      throw crossrefError instanceof Error ? crossrefError : new Error('DOI 查詢失敗');
    }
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
