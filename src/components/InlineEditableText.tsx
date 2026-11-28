import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../lib/util';

interface Props {
  /** 目前儲存的值（編輯中不會被外部更新覆蓋） */
  value: string;
  /** 寫入；回傳 Promise 時可讓上層顯示「儲存中…」 */
  onSave: (next: string) => void | Promise<unknown>;
  placeholder?: string;
  /** 多行（Enter 換行）；否則為單行（Enter 完成，換行會轉成空白） */
  multiline?: boolean;
  /** 多行時按 Enter 也直接完成（標題用；Shift+Enter 換行） */
  submitOnEnter?: boolean;
  /** 套用在「顯示」與「編輯」兩種狀態的字體樣式，確保切換時零跳動 */
  className?: string;
  /** 顯示狀態的自訂內容（例如格式化後的作者），未提供時顯示 value */
  display?: ReactNode;
  /** 停止輸入多久後自動存檔（毫秒） */
  debounce?: number;
  ariaLabel?: string;
}

/**
 * 原地點擊編輯：平常是純文字，點一下原地變成字體完全相同的無邊框輸入框。
 * - 打字只更新本地 state；停止輸入 500ms、失去焦點、單行按 Enter 時自動存檔
 * - Esc：放棄本次修改並還原成編輯前的文字（若途中已自動存過，會寫回原值）
 */
export function InlineEditableText({
  value,
  onSave,
  placeholder = '—',
  multiline = false,
  submitOnEnter = false,
  className,
  display,
  debounce = 500,
  ariaLabel,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const original = useRef(value);
  const lastSaved = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  // 共用排版：顯示與編輯狀態相同的內距、行高與換行規則
  const shared = cx('block w-full rounded-md px-1.5 py-0.5 -mx-1.5 whitespace-pre-wrap break-words', className);

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  const commit = useCallback((next: string) => {
    clearTimer();
    if (next === lastSaved.current) return;
    lastSaved.current = next;
    void onSaveRef.current(next);
  }, []);

  const autosize = useCallback(() => {
    const el = fieldRef.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  // 未編輯時跟著外部資料更新（例如雲端同步或列表上的修改）
  useEffect(() => {
    if (!editing) {
      setDraft(value);
      lastSaved.current = value;
    }
  }, [value, editing]);

  useLayoutEffect(() => {
    if (!editing) return;
    const el = fieldRef.current;
    if (!el) return;
    autosize();
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, [editing, autosize]);

  // 卸載（例如切換到下一篇文獻）時把尚未存的內容寫出
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
        const el = fieldRef.current;
        if (el && el.value !== lastSaved.current) void onSaveRef.current(el.value);
      }
    },
    [],
  );

  const start = () => {
    original.current = value;
    lastSaved.current = value;
    setDraft(value);
    setEditing(true);
  };

  const finish = () => {
    commit(draft);
    setEditing(false);
  };

  const cancel = () => {
    clearTimer();
    if (lastSaved.current !== original.current) {
      lastSaved.current = original.current;
      void onSaveRef.current(original.current);
    }
    setDraft(original.current);
    setEditing(false);
  };

  const change = (raw: string) => {
    // 單行欄位：貼上的換行一律轉為空白
    const next = multiline ? raw : raw.replace(/\s*\n\s*/g, ' ');
    setDraft(next);
    clearTimer();
    timer.current = setTimeout(() => commit(next), debounce);
    requestAnimationFrame(autosize);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
      return;
    }
    if (e.key === 'Enter' && (!multiline || (submitOnEnter && !e.shiftKey))) {
      e.preventDefault();
      finish();
    }
  };

  if (editing) {
    // 單行與多行都使用自動撐高的 textarea：長文字的換行位置與顯示狀態完全一致
    return (
      <textarea
        ref={fieldRef}
        rows={1}
        aria-label={ariaLabel}
        value={draft}
        placeholder={placeholder}
        onChange={(e) => change(e.target.value)}
        onBlur={finish}
        onKeyDown={onKeyDown}
        className={cx(
          shared,
          'resize-none overflow-hidden bg-black/[0.04] outline-none ring-1 ring-accent/30 placeholder:text-faint dark:bg-white/10',
        )}
      />
    );
  }

  const empty = !value.trim();
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={ariaLabel ? `編輯${ariaLabel}` : undefined}
      className={cx(shared, 'cursor-text transition-colors hover:bg-black/5 dark:hover:bg-white/10')}
      onClick={start}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          start();
        }
      }}
    >
      {/* 佔位文字用獨立的 span 上色，避免被外部傳入的文字顏色蓋掉 */}
      {empty ? <span className="text-faint">{placeholder}</span> : display ?? value}
    </div>
  );
}
