/** 註冊 Service Worker；有新版本時呼叫 onUpdate，由使用者決定何時重新整理 */
let registered = false;

export function registerServiceWorker(onUpdate: (apply: () => void) => void): void {
  if (registered || !import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  registered = true;
  let applying = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // 首次安裝時 clients.claim() 也會觸發 controllerchange，只有使用者按下更新才重新整理
    if (applying) window.location.reload();
  });
  const start = () => {
    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then((reg) => {
        const offer = (worker: ServiceWorker) =>
          onUpdate(() => {
            applying = true;
            worker.postMessage({ type: 'SKIP_WAITING' });
          });
        if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) offer(nw);
          });
        });
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') void reg.update().catch(() => undefined);
        });
      })
      .catch(() => undefined);
  };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
