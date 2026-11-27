import type { Reference } from '../types';
import { shortAuthorYear, sortForBibliography } from './apa';

export const linkOf = (r: Reference): string => (r.doi ? `https://doi.org/${r.doi}` : r.url ?? '');

/** 純網址清單（每行一個網址） */
export function urlList(refs: Reference[]): string {
  return sortForBibliography(refs)
    .map(linkOf)
    .filter(Boolean)
    .join('\n');
}

/** 「標題：網址」條列格式 */
export function titleUrlList(refs: Reference[]): string {
  return sortForBibliography(refs)
    .map((r) => {
      const link = linkOf(r);
      const sep = r.language === 'zh' ? '：' : ': ';
      return link ? `- ${r.title}${sep}${link}` : `- ${r.title}`;
    })
    .join('\n');
}

/** Markdown 超連結：- [作者 (年份). 標題](網址) */
export function markdownList(refs: Reference[]): string {
  const esc = (s: string) => s.replace(/([[\]])/g, '\\$1');
  return sortForBibliography(refs)
    .map((r) => {
      const year = r.year || (r.language === 'zh' ? '無日期' : 'n.d.');
      const label = r.authors.length || r.siteName ? `${shortAuthorYear(r)}. ${r.title}` : `${r.title} (${year})`;
      const link = linkOf(r);
      return link ? `- [${esc(label)}](${link.replace(/\)/g, '%29')})` : `- ${label}`;
    })
    .join('\n');
}
