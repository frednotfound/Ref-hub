/*
 * 內容腳本：只在 Ref-Desk 網站上運作（以 <meta name="litlib-app"> 判斷）。
 * 1. 告訴網站「小工具已安裝」（data-litlib-extension 屬性 + postMessage）
 * 2. 記下網站網址，讓 popup 知道要把資料送去哪裡
 * 3. 接收網站送來的專案清單，讓 popup 可以選擇要存入哪個專案
 */
(() => {
  if (!document.querySelector('meta[name="litlib-app"]')) return;

  const version = chrome.runtime.getManifest().version;
  document.documentElement.dataset.litlibExtension = version;

  const siteUrl = location.origin + location.pathname.replace(/[^/]*$/, '');
  chrome.storage.local.set({ siteUrl });

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.type !== 'LITLIB_PROJECTS' || !Array.isArray(data.projects)) return;
    const projects = data.projects
      .slice(0, 300)
      .filter((p) => p && typeof p.id === 'string')
      .map((p) => ({ id: p.id, name: String(p.name || '').slice(0, 80) }));
    chrome.storage.local.set({ projects, projectsAt: Date.now(), siteUrl });
  });

  window.postMessage({ type: 'LITLIB_EXTENSION_READY', version }, location.origin);
})();
