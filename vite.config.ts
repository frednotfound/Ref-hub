import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/* -------------------------------------------------------------------------- */
/*  PWA 設定（零依賴的自製外掛：產生 manifest.webmanifest 與 sw.js）            */
/* -------------------------------------------------------------------------- */

const PWA = {
  name: 'Ref-Desk',
  shortName: 'Ref-Desk',
  description: '輕量級個人書目與文獻管理（純前端、資料只存在你的裝置）',
  themeColor: '#334155',
  backgroundColor: '#f8fafc',
  /** 這些公開檔案（public/）會被預先快取 */
  publicFiles: ['icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'],
  /** 大型、按需載入的檔案不預先快取（第一次使用時才以 runtime cache 保存） */
  skipPrecache: /(pdf|Pdf|\.map$)/,
};

function hashString(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function serviceWorkerSource(version: string, precache: string[]): string {
  return `/* Ref-Desk service worker — generated at build time */
const CACHE = 'litlib-${version}';
const PRECACHE = ${JSON.stringify(precache)};

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)));
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('litlib-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;

  if (req.mode === 'navigate') {
    // App shell：快取優先，確保離線與秒開；新版本由 SW 更新流程提示使用者重新整理
    event.respondWith(
      caches.match(new URL('./index.html', self.registration.scope).href)
        .then((hit) => hit || fetch(req))
        .catch(() => fetch(req))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res.ok && res.type === 'basic' && url.pathname.includes('/assets/')) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      });
    })
  );
});
`;
}

function litlibPwa(): Plugin {
  return {
    name: 'litlib-pwa',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: () => [
        { tag: 'link', attrs: { rel: 'manifest', href: './manifest.webmanifest' }, injectTo: 'head' },
      ],
    },
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle).filter((f) => f !== 'sw.js' && f !== 'manifest.webmanifest');
      const precache = [
        './',
        './index.html',
        './manifest.webmanifest',
        ...PWA.publicFiles.map((f) => `./${f}`),
        ...files.filter((f) => f !== 'index.html' && !PWA.skipPrecache.test(f)).map((f) => `./${f}`),
      ];
      const version = hashString(files.sort().join('|'));
      const manifest = {
        name: PWA.name,
        short_name: PWA.shortName,
        description: PWA.description,
        lang: 'zh-Hant-TW',
        start_url: './',
        scope: './',
        display: 'standalone',
        theme_color: PWA.themeColor,
        background_color: PWA.backgroundColor,
        icons: [
          { src: './icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: './icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: './icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: './icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      };
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: JSON.stringify(manifest, null, 2) });
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: serviceWorkerSource(version, precache) });
    },
  };
}

/* -------------------------------------------------------------------------- */

export default defineConfig({
  // 相對路徑：不論 repo 名稱為何，部署到 https://<user>.github.io/<repo>/ 都能正常運作
  base: './',
  plugins: [react(), tailwindcss(), litlibPwa()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/pdfjs-dist')) return 'pdfjs';
          if (id.includes('node_modules/react')) return 'react';
          return undefined;
        },
      },
    },
  },
  worker: { format: 'es' },
});
