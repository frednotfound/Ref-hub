import { useEffect, useMemo } from 'react';
import { useDebouncedValue } from './hooks';
import { buildIndex, runSearch, type SearchResult } from './lib/search';
import { useLibrary } from './store/library';
import type { Reference } from './types';

/** 對指定的文獻集合進行搜尋；query 為空時回傳 null（不篩選） */
export function useSearch(refs: Reference[], query: string): SearchResult | null {
  const { pdfTexts, digestTexts, textsVersion, ensureTexts } = useLibrary();
  const q = useDebouncedValue(query.trim(), 120);
  const active = q.length > 0;

  useEffect(() => {
    if (active) ensureTexts();
  }, [active, ensureTexts]);

  const index = useMemo(
    () => (active ? buildIndex(refs, pdfTexts, digestTexts) : null),
    // textsVersion 變動代表 PDF 全文已載入或更新
    [refs, pdfTexts, digestTexts, textsVersion, active],
  );
  return useMemo(() => (index ? runSearch(index, q) : null), [index, q]);
}
