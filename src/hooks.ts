import { useCallback, useEffect, useRef, useState } from 'react';
import type { View } from './types';

export function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => (typeof window !== 'undefined' ? window.matchMedia(query).matches : false));
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return match;
}

export function useDebouncedValue<T>(value: T, delay: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return v;
}

/**
 * 自動儲存：本地狀態即時更新畫面（樂觀 UI），延遲寫入；卸載前會把尚未儲存的內容寫出。
 */
export function useAutosave<T>(external: T, save: (v: T) => void, delay = 600) {
  const [value, setValue] = useState(external);
  const [saved, setSaved] = useState(true);
  const pending = useRef<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveRef = useRef(save);
  saveRef.current = save;

  // 外部資料變更（例如雲端同步）且本地無未存修改時，跟著更新
  useEffect(() => {
    if (pending.current === null) setValue(external);
  }, [external]);

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current !== null) {
      saveRef.current(pending.current);
      pending.current = null;
      setSaved(true);
    }
  }, []);

  const change = useCallback(
    (v: T) => {
      setValue(v);
      pending.current = v;
      setSaved(false);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, delay);
    },
    [delay, flush],
  );

  useEffect(() => flush, [flush]);

  return { value, change, saved, flush };
}

/* ---------------------------- Hash 路由 ---------------------------- */

export function parseHash(hash: string): View {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'project' && parts[1]) return { kind: 'project', id: parts[1] };
  if (parts[0] === 'ref' && parts[1]) return { kind: 'ref', id: parts[1] };
  if (parts[0] === 'all') return { kind: 'all' };
  if (parts[0] === 'trash') return { kind: 'trash' };
  return { kind: 'lobby' };
}

export function viewToHash(v: View): string {
  switch (v.kind) {
    case 'project':
      return `#/project/${encodeURIComponent(v.id)}`;
    case 'ref':
      return `#/ref/${encodeURIComponent(v.id)}`;
    case 'all':
      return '#/all';
    case 'trash':
      return '#/trash';
    default:
      return '#/';
  }
}

export function useHashView(): [View, (v: View, replace?: boolean) => void] {
  const [view, setView] = useState<View>(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => setView(parseHash(window.location.hash));
    window.addEventListener('hashchange', on);
    window.addEventListener('popstate', on);
    return () => {
      window.removeEventListener('hashchange', on);
      window.removeEventListener('popstate', on);
    };
  }, []);
  const navigate = useCallback((v: View, replace = false) => {
    const hash = viewToHash(v);
    if (replace) history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
    else if (window.location.hash !== hash) history.pushState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
    setView(v);
  }, []);
  return [view, navigate];
}
