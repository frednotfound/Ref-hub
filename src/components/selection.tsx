import { useCallback, useEffect, useState, type RefObject } from 'react';
import { Quote } from 'lucide-react';

export interface SelectionInfo {
  x: number;
  y: number;
  text: string;
  page?: number;
}

/** 清理反白文字：合併空白、去除中文字之間的多餘空格與英文斷字連字號 */
export function cleanSelection(s: string): string {
  return s
    .replace(/\s+/g, ' ')
    .replace(/([a-z])- ([a-z])/g, '$1$2')
    .replace(/([　-鿿＀-￯])\s+(?=[　-鿿＀-￯])/g, '$1')
    .trim();
}

/**
 * 監聽容器內的文字反白，回傳浮動按鈕位置（相對於容器的捲動內容座標）。
 */
export function useSelectionPopup(containerRef: RefObject<HTMLElement | null>) {
  const [sel, setSel] = useState<SelectionInfo | null>(null);

  const read = useCallback(() => {
    const host = containerRef.current;
    const s = window.getSelection();
    if (!host || !s || s.isCollapsed || !s.rangeCount) {
      setSel(null);
      return;
    }
    const range = s.getRangeAt(0);
    if (!host.contains(range.commonAncestorContainer)) {
      setSel(null);
      return;
    }
    const text = cleanSelection(s.toString());
    if (text.length < 2) {
      setSel(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    const startEl = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
    const pageEl = startEl?.closest<HTMLElement>('[data-page]');
    const page = pageEl ? Number(pageEl.dataset.page) : undefined;
    setSel({
      x: rect.left - hostRect.left + host.scrollLeft + rect.width / 2,
      y: rect.top - hostRect.top + host.scrollTop,
      text,
      page,
    });
  }, [containerRef]);

  useEffect(() => {
    const host = containerRef.current;
    if (!host) return;
    const onUp = () => setTimeout(read, 0);
    const onSelChange = () => {
      const s = window.getSelection();
      if (!s || s.isCollapsed) setSel(null);
    };
    host.addEventListener('mouseup', onUp);
    host.addEventListener('touchend', onUp);
    host.addEventListener('keyup', onUp);
    document.addEventListener('selectionchange', onSelChange);
    return () => {
      host.removeEventListener('mouseup', onUp);
      host.removeEventListener('touchend', onUp);
      host.removeEventListener('keyup', onUp);
      document.removeEventListener('selectionchange', onSelChange);
    };
  }, [containerRef, read]);

  const clear = useCallback(() => {
    window.getSelection()?.removeAllRanges();
    setSel(null);
  }, []);

  return { sel, clear };
}

export function QuoteButton({ sel, onSave }: { sel: SelectionInfo; onSave: (s: SelectionInfo) => void }) {
  return (
    <button
      className="absolute z-30 flex -translate-x-1/2 -translate-y-full animate-fade-in items-center gap-1 rounded-lg bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-white shadow-lg hover:bg-brand-700"
      style={{ left: sel.x, top: sel.y - 6 }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onSave(sel)}
    >
      <Quote size={12} /> 存為引用句{sel.page ? `（p.${sel.page}）` : ''}
    </button>
  );
}
