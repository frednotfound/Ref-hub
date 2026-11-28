import type { ClipPayload, RefDraft } from '../types';
import { detectLang, extractDoi, parseAuthorName, todayYmd, yearFrom, ymdFrom } from './util';

/**
 * 擴充功能傳來的 ?clip= 參數格式：
 *   'z' + base64url(deflate-raw(UTF-8 JSON))   （有 CompressionStream 時）
 *   'j' + base64url(UTF-8 JSON)                （備援）
 */
function base64UrlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function inflate(bytes: Uint8Array): Promise<string> {
  const stream = new Blob([bytes.buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).text();
}

export async function decodeClip(param: string): Promise<ClipPayload | null> {
  try {
    const kind = param[0];
    const bytes = base64UrlToBytes(param.slice(1));
    const json = kind === 'z' ? await inflate(bytes) : new TextDecoder().decode(bytes);
    const data = JSON.parse(json) as Partial<ClipPayload>;
    if (!data || typeof data.url !== 'string') return null;
    return {
      v: 1,
      title: String(data.title ?? '').slice(0, 500),
      url: data.url,
      doi: data.doi ? String(data.doi) : undefined,
      authors: Array.isArray(data.authors) ? data.authors.map(String).slice(0, 50) : undefined,
      date: data.date ? String(data.date) : undefined,
      siteName: data.siteName ? String(data.siteName) : undefined,
      journal: data.journal ? String(data.journal) : undefined,
      volume: data.volume ? String(data.volume) : undefined,
      issue: data.issue ? String(data.issue) : undefined,
      pages: data.pages ? String(data.pages) : undefined,
      publisher: data.publisher ? String(data.publisher) : undefined,
      lang: data.lang ? String(data.lang) : undefined,
      text: data.text ? String(data.text).slice(0, 20000) : undefined,
      abstract: data.abstract ? String(data.abstract).slice(0, 6000) : undefined,
      project: data.project ? String(data.project) : undefined,
    };
  } catch {
    return null;
  }
}

export function clipToDraft(c: ClipPayload): RefDraft {
  const doi = c.doi ? extractDoi(c.doi) ?? undefined : undefined;
  const title = c.title || c.url;
  return {
    type: c.journal || doi ? 'journal' : 'website',
    language: c.lang?.toLowerCase().startsWith('zh') ? 'zh' : detectLang(title),
    title,
    authors: (c.authors ?? []).map(parseAuthorName).filter((a) => a.family || a.given),
    year: yearFrom(c.date),
    publishedDate: ymdFrom(c.date) || undefined,
    doi,
    url: c.url,
    accessDate: todayYmd(),
    siteName: c.siteName,
    journal: c.journal,
    volume: c.volume,
    issue: c.issue,
    pages: c.pages,
    publisher: c.publisher,
    snapshotText: c.text,
    abstract: c.abstract,
  };
}
