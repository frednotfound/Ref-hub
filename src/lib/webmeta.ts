import type { RefDraft } from '../types';
import { fetchDoi, ncbiIdFromUrl, ncbiToDoi } from './crossref';
import { settings } from './settings';
import { decodeEntities, detectLang, extractDoi, parseAuthorName, todayYmd, yearFrom, ymdFrom } from './util';

export interface WebMetaResult {
  draft: RefDraft;
  /** false 代表網站阻擋跨站讀取，只建立了基本資料 */
  complete: boolean;
}

function titleFromUrl(u: URL): string {
  const seg = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? '');
  const clean = seg.replace(/\.(html?|php|aspx?)$/i, '').replace(/[-_]+/g, ' ').trim();
  return clean || u.hostname;
}

async function fetchHtml(url: string): Promise<string> {
  const attempt = async (target: string) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const res = await fetch(target, { signal: ctrl.signal, credentials: 'omit' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    return await attempt(url);
  } catch (err) {
    const proxy = settings.getProxy();
    if (!proxy) throw err;
    const target = proxy.includes('{url}') ? proxy.replace('{url}', encodeURIComponent(url)) : proxy + encodeURIComponent(url);
    return attempt(target);
  }
}

function parseHtml(html: string, url: string): RefDraft {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const metas = (name: string): string[] =>
    Array.from(doc.querySelectorAll<HTMLMetaElement>(`meta[name="${name}" i], meta[property="${name}" i]`))
      .map((m) => decodeEntities(m.content || '').trim())
      .filter(Boolean);
  const one = (...names: string[]): string => {
    for (const n of names) {
      const v = metas(n)[0];
      if (v) return v;
    }
    return '';
  };

  const title =
    one('citation_title', 'dc.title', 'og:title', 'twitter:title') || decodeEntities(doc.title || '').trim();
  const authorNames = metas('citation_author').length
    ? metas('citation_author')
    : metas('dc.creator').length
      ? metas('dc.creator')
      : metas('author');
  const date = one(
    'citation_publication_date',
    'citation_date',
    'citation_online_date',
    'article:published_time',
    'dc.date',
    'date',
  );
  const doi = one('citation_doi', 'dc.identifier', 'prism.doi');
  const journal = one('citation_journal_title', 'prism.publicationname');

  doc.querySelectorAll('script,style,noscript,nav,header,footer,aside,form,svg,iframe').forEach((n) => n.remove());
  const root = doc.querySelector('article') ?? doc.querySelector('main') ?? doc.body;
  const text = (root?.textContent ?? '').replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

  const draft: RefDraft = {
    type: journal || extractDoi(doi) ? 'journal' : 'website',
    title,
    authors: authorNames.slice(0, 50).map(parseAuthorName),
    year: yearFrom(date),
    publishedDate: ymdFrom(date) || undefined,
    siteName: one('og:site_name', 'citation_publisher') || new URL(url).hostname.replace(/^www\./, ''),
    journal: journal || undefined,
    volume: one('citation_volume') || undefined,
    issue: one('citation_issue') || undefined,
    pages: [one('citation_firstpage'), one('citation_lastpage')].filter(Boolean).join('-') || undefined,
    publisher: one('citation_publisher', 'dc.publisher') || undefined,
    doi: extractDoi(doi) ?? undefined,
    url,
    accessDate: todayYmd(),
    snapshotText: text ? text.slice(0, 20000) : undefined,
    abstract: one('citation_abstract', 'dc.description', 'description', 'og:description') || undefined,
  };
  draft.language = detectLang(title);
  return draft;
}

/** 解析網址：學術網址優先轉為 DOI 查詢，否則讀取網頁 meta 標籤 */
export async function fetchWebMeta(url: string): Promise<WebMetaResult> {
  const u = new URL(url);

  // PubMed Central／PubMed：先用 NIH ID 轉換取得 DOI，再走 Crossref；保留原始網址
  const ncbi = ncbiIdFromUrl(url);
  if (ncbi) {
    const doi = await ncbiToDoi(ncbi.kind, ncbi.id);
    if (doi) {
      try {
        const draft = await fetchDoi(doi);
        return { draft: { ...draft, url, accessDate: todayYmd() }, complete: true };
      } catch {
        /* Crossref 失敗：往下嘗試讀網頁 */
      }
    }
  }

  const doiInUrl = extractDoi(decodeURIComponent(u.pathname + u.search));
  if (doiInUrl) {
    try {
      const draft = await fetchDoi(doiInUrl);
      return { draft: { ...draft, url, accessDate: todayYmd() }, complete: true };
    } catch {
      /* 繼續嘗試讀網頁 */
    }
  }

  try {
    const html = await fetchHtml(url);
    const draft = parseHtml(html, url);
    if (draft.doi) {
      try {
        const enriched = await fetchDoi(draft.doi);
        return {
          draft: { ...enriched, url, accessDate: draft.accessDate, snapshotText: draft.snapshotText, abstract: enriched.abstract ?? draft.abstract },
          complete: true,
        };
      } catch {
        /* 使用網頁 meta */
      }
    }
    return { draft, complete: true };
  } catch {
    const title = titleFromUrl(u);
    return {
      draft: {
        type: 'website',
        title,
        language: detectLang(title),
        siteName: u.hostname.replace(/^www\./, ''),
        url,
        accessDate: todayYmd(),
        authors: [],
        year: '',
      },
      complete: false,
    };
  }
}
