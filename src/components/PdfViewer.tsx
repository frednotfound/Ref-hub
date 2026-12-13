import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Loader2, Minus, Plus } from 'lucide-react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { loadPdfjs } from '../lib/pdf';
import { clamp } from '../lib/util';
import { QuoteButton, useSelectionPopup, type SelectionInfo } from './selection';

interface Props {
  blob: Blob;
  initialScroll?: number;
  jump?: { page: number; nonce: number };
  /** 跳頁完成後通知（讓上層清掉 jump，避免重新掛載時又跳一次） */
  onJumped?: () => void;
  onPosition?: (scrollTop: number, page: number) => void;
  /** 未提供時不顯示「存為引用句」（例如閱讀中文摘要時） */
  onQuote?: (s: SelectionInfo) => void;
  /** 提供時，文字中的頁碼錨點（paper-digest 的 [p. 3]）可點擊，回傳頁碼 */
  onPageAnchor?: (page: number) => void;
}

/** paper-digest 的頁碼錨點：[p. 3]、[p. 3–4]、[p. 3, 7] → 取第一個頁碼 */
const ANCHOR_RE = /\[p\.\s*(\d+)[^\]]*\]/g;

/** 把文字層中的錨點包成 <a class="pdf-anchor">（只有錨點本身可點，不影響整句的選取） */
function markAnchors(container: HTMLElement) {
  container.querySelectorAll('span').forEach((span) => {
    const node = span.firstChild;
    if (!node || node.nodeType !== Node.TEXT_NODE || span.childNodes.length !== 1) return;
    const text = node.textContent ?? '';
    const matches = [...text.matchAll(ANCHOR_RE)];
    if (!matches.length) return;
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of matches) {
      const at = m.index ?? 0;
      if (at > last) frag.append(text.slice(last, at));
      const a = document.createElement('a');
      a.className = 'pdf-anchor';
      a.dataset.page = m[1];
      a.textContent = m[0];
      frag.append(a);
      last = at + m[0].length;
    }
    if (last < text.length) frag.append(text.slice(last));
    span.replaceChildren(frag);
  });
}

interface PageProps {
  doc: PDFDocumentProxy;
  num: number;
  scale: number;
  base: { w: number; h: number };
  root: HTMLElement;
  anchors?: boolean;
}

/** 單頁：進入可視範圍附近才渲染，遠離時釋放 canvas 以節省記憶體 */
function PdfPage({ doc, num, scale, base, root, anchors }: PageProps) {
  const holder = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [size, setSize] = useState<{ w: number; h: number; s: number } | null>(null);

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => setNear(entries[0]?.isIntersecting ?? false), {
      root,
      rootMargin: '1200px 0px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    if (!near) {
      const c = canvasRef.current;
      if (c) {
        c.width = 0;
        c.height = 0;
      }
      textRef.current?.replaceChildren();
      return;
    }
    let cancelled = false;
    let task: RenderTask | null = null;
    let textLayer: { cancel: () => void } | null = null;
    (async () => {
      const lib = await loadPdfjs();
      const page = await doc.getPage(num);
      if (cancelled) return;
      const viewport = page.getViewport({ scale });
      setSize({ w: viewport.width, h: viewport.height, s: scale });
      const canvas = canvasRef.current;
      const textDiv = textRef.current;
      if (!canvas || !textDiv) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      task = page.render({ canvas, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      try {
        await task.promise;
      } catch {
        return; // 被取消
      }
      if (cancelled) return;
      textDiv.replaceChildren();
      const tl = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: textDiv, viewport });
      textLayer = tl;
      try {
        await tl.render();
        if (anchors && !cancelled) markAnchors(textDiv);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
      textLayer?.cancel();
    };
  }, [near, doc, num, scale, anchors]);

  const fresh = size && size.s === scale ? size : null;
  const w = fresh?.w ?? base.w * scale;
  const h = fresh?.h ?? base.h * scale;
  return (
    <div
      ref={holder}
      data-page={num}
      className="pdf-page"
      style={{ width: w, height: h, '--scale-factor': scale, '--total-scale-factor': scale } as CSSProperties}
    >
      <canvas ref={canvasRef} />
      <div ref={textRef} className="textLayer" />
      {!near && <div className="absolute inset-0 flex items-center justify-center text-xs text-stone-300">{num}</div>}
    </div>
  );
}

export default function PdfViewer({ blob, initialScroll = 0, jump, onJumped, onPosition, onQuote, onPageAnchor }: Props) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [base, setBase] = useState<{ w: number; h: number } | null>(null);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const restored = useRef(false);
  const { sel, clear } = useSelectionPopup(scrollRef);

  useEffect(() => {
    let alive = true;
    let task: PDFDocumentLoadingTask | null = null;
    restored.current = false;
    setDoc(null);
    setError('');
    (async () => {
      try {
        const lib = await loadPdfjs();
        const data = new Uint8Array(await blob.arrayBuffer());
        task = lib.getDocument({ data });
        const loaded = await task.promise;
        if (!alive) return;
        const p1 = await loaded.getPage(1);
        const vp = p1.getViewport({ scale: 1 });
        setBase({ w: vp.width, h: vp.height });
        setDoc(loaded);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      alive = false;
      void task?.destroy();
    };
  }, [blob]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // 拖曳分隔線時避免每一幀都重新渲染 PDF：寬度變化以防抖方式套用
    let t: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0;
      clearTimeout(t);
      t = setTimeout(() => setWidth((prev) => (Math.abs(prev - w) > 1 ? w : prev)), 120);
    });
    ro.observe(el);
    return () => {
      clearTimeout(t);
      ro.disconnect();
    };
  }, []);

  const scale = base && width ? clamp(((width - 32) / base.w) * zoom, 0.25, 6) : 1;

  // 還原背景分頁的捲動位置
  useLayoutEffect(() => {
    if (!doc || !base || !width || restored.current) return;
    restored.current = true;
    if (scrollRef.current && initialScroll) scrollRef.current.scrollTop = initialScroll;
  }, [doc, base, width, initialScroll]);

  const goTo = useCallback((n: number) => {
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-page="${n}"]`);
    if (!el || !scrollRef.current) return false;
    scrollRef.current.scrollTop = el.offsetTop - 8;
    return true;
  }, []);

  // 每個跳頁請求只執行一次；剛掛載（例如從摘要點錨點切回原文）時等頁面排版完成再跳
  const jumped = useRef<number | null>(null);
  const settling = useRef<{ page: number; until: number } | null>(null);
  useEffect(() => {
    if (!jump || !doc || !base || !width || jumped.current === jump.nonce) return;
    if (goTo(jump.page)) {
      jumped.current = jump.nonce;
      settling.current = { page: jump.page, until: Date.now() + 1000 };
      onJumped?.();
    }
  }, [jump, doc, base, width, goTo, onJumped]);

  // 剛掛載時捲軸出現會讓寬度（縮放）再變一次，頁面位置跟著移動：跳頁後短時間內重新對準
  useEffect(() => {
    const s = settling.current;
    if (s && Date.now() < s.until) goTo(s.page);
  }, [scale, goTo]);

  const rafRef = useRef(0);
  const onScroll = () => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      const host = scrollRef.current;
      if (!host) return;
      const probe = host.scrollTop + host.clientHeight * 0.3;
      const pages = host.querySelectorAll<HTMLElement>('[data-page]');
      let current = 1;
      for (const p of pages) {
        if (p.offsetTop <= probe) current = Number(p.dataset.page);
        else break;
      }
      setPage(current);
      onPosition?.(host.scrollTop, current);
    });
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-stone-200/70">
      <div className="flex items-center gap-1 border-b border-line bg-surface/90 px-3 py-1.5 text-xs backdrop-blur">
        {doc ? (
          <>
            <form
              className="flex items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                const n = Number(new FormData(e.currentTarget).get('p'));
                if (n >= 1 && n <= doc.numPages) goTo(n);
              }}
            >
              <input key={page} name="p" defaultValue={page} className="w-12 rounded border border-line px-1 py-0.5 text-center" aria-label="頁碼" />
              <span className="text-muted">/ {doc.numPages}</span>
            </form>
            <span className="flex-1" />
            <button className="btn-icon h-7 w-7" aria-label="縮小" onClick={() => setZoom((z) => clamp(z / 1.15, 0.4, 4))}>
              <Minus size={14} />
            </button>
            <button className="w-12 text-center tabular-nums text-muted hover:text-ink" title="符合寬度" onClick={() => setZoom(1)}>
              {Math.round(zoom * 100)}%
            </button>
            <button className="btn-icon h-7 w-7" aria-label="放大" onClick={() => setZoom((z) => clamp(z * 1.15, 0.4, 4))}>
              <Plus size={14} />
            </button>
          </>
        ) : (
          <span className="text-muted">{error ? `PDF 載入失敗：${error}` : '載入 PDF 閱讀器…'}</span>
        )}
      </div>
      <div
        ref={(el) => {
          scrollRef.current = el;
          if (el && el !== root) setRoot(el);
        }}
        className="relative min-h-0 flex-1 overflow-auto px-4 py-4"
        onScroll={onScroll}
        onClick={
          onPageAnchor
            ? (e) => {
                const a = (e.target as HTMLElement).closest<HTMLElement>('a.pdf-anchor');
                if (!a) return;
                const ws = window.getSelection();
                if (ws && !ws.isCollapsed) return;
                const page = Number(a.dataset.page);
                if (page > 0) onPageAnchor(page);
              }
            : undefined
        }
      >
        {!doc && !error && (
          <div className="flex h-full items-center justify-center text-muted">
            <Loader2 className="animate-spin" size={22} />
          </div>
        )}
        {doc && base && root && width > 0 &&
          Array.from({ length: doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} num={i + 1} scale={scale} base={base} root={root} anchors={Boolean(onPageAnchor)} />)}
        {sel && onQuote && (
          <QuoteButton
            sel={sel}
            onSave={(s) => {
              onQuote(s);
              clear();
            }}
          />
        )}
      </div>
    </div>
  );
}
