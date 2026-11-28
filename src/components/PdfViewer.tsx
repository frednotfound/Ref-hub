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
  onPosition?: (scrollTop: number, page: number) => void;
  onQuote: (s: SelectionInfo) => void;
}

interface PageProps {
  doc: PDFDocumentProxy;
  num: number;
  scale: number;
  base: { w: number; h: number };
  root: HTMLElement;
}

/** 單頁：進入可視範圍附近才渲染，遠離時釋放 canvas 以節省記憶體 */
function PdfPage({ doc, num, scale, base, root }: PageProps) {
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
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
      textLayer?.cancel();
    };
  }, [near, doc, num, scale]);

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

export default function PdfViewer({ blob, initialScroll = 0, jump, onPosition, onQuote }: Props) {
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
    if (el && scrollRef.current) scrollRef.current.scrollTop = el.offsetTop - 8;
  }, []);

  useEffect(() => {
    if (jump && doc) goTo(jump.page);
  }, [jump, doc, goTo]);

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
      >
        {!doc && !error && (
          <div className="flex h-full items-center justify-center text-muted">
            <Loader2 className="animate-spin" size={22} />
          </div>
        )}
        {doc && base && root && width > 0 &&
          Array.from({ length: doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} num={i + 1} scale={scale} base={base} root={root} />)}
        {sel && (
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
