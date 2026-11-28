/* Ref-Desk 文獻擷取小工具 popup（Manifest V3，無任何外部依賴） */
const DEFAULT_SITE = 'https://frednotfound.github.io/litlib/';
/** 網址長度上限：保守控制在 GitHub Pages 與瀏覽器都能接受的範圍 */
const MAX_PARAM = 7000;

const $ = (id) => document.getElementById(id);
let scraped = null;

/** 在目標分頁內執行：讀取學術 meta 標籤與頁面文字 */
function scrapePage() {
  const metas = (name) =>
    Array.from(document.querySelectorAll(`meta[name="${name}" i], meta[property="${name}" i]`))
      .map((m) => (m.getAttribute('content') || '').trim())
      .filter(Boolean);
  const one = (...names) => {
    for (const n of names) {
      const v = metas(n)[0];
      if (v) return v;
    }
    return '';
  };
  const root = document.querySelector('article') || document.querySelector('main') || document.querySelector('[role="main"]') || document.body;
  const clone = root ? root.cloneNode(true) : null;
  if (clone) clone.querySelectorAll('script,style,noscript,nav,header,footer,aside,form,svg,iframe,button').forEach((n) => n.remove());
  const text = (clone ? clone.textContent || '' : '')
    .replace(/[ \t ]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const first = one('citation_firstpage');
  const last = one('citation_lastpage');
  let authors = metas('citation_author');
  if (!authors.length) authors = metas('dc.creator');
  if (!authors.length) authors = metas('author');
  return {
    title: one('citation_title', 'dc.title', 'og:title', 'twitter:title') || document.title,
    url: location.href,
    doi: one('citation_doi', 'prism.doi', 'dc.identifier'),
    authors: authors.slice(0, 50),
    date: one('citation_publication_date', 'citation_date', 'citation_online_date', 'article:published_time', 'dc.date'),
    journal: one('citation_journal_title', 'prism.publicationname'),
    volume: one('citation_volume', 'prism.volume'),
    issue: one('citation_issue', 'prism.number'),
    pages: first && last ? `${first}-${last}` : first,
    publisher: one('citation_publisher', 'dc.publisher'),
    siteName: one('og:site_name'),
    abstract: one('citation_abstract', 'dc.description', 'description', 'og:description').slice(0, 6000),
    lang: document.documentElement.lang || '',
    text: text.slice(0, 20000),
  };
}

function bytesToBase64Url(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function encodePayload(obj) {
  const json = new TextEncoder().encode(JSON.stringify(obj));
  if (typeof CompressionStream !== 'undefined') {
    const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const buf = new Uint8Array(await new Response(stream).arrayBuffer());
    return 'z' + bytesToBase64Url(buf);
  }
  return 'j' + bytesToBase64Url(json);
}

/** 依網址長度上限逐步縮短頁面文字 */
async function buildParam(payload) {
  let text = payload.text || '';
  for (let i = 0; i < 12; i++) {
    const encoded = await encodePayload({ ...payload, text: text || undefined });
    if (encoded.length <= MAX_PARAM || !text) return encoded;
    text = text.slice(0, Math.floor(text.length * 0.6));
  }
  const encoded = await encodePayload({ ...payload, text: undefined });
  if (encoded.length <= MAX_PARAM) return encoded;
  return encodePayload({ ...payload, text: undefined, abstract: payload.abstract ? payload.abstract.slice(0, 1500) : undefined });
}

function renderMeta(d) {
  const meta = $('meta');
  meta.textContent = '';
  const add = (label, gray) => {
    const s = document.createElement('span');
    s.className = gray ? 'chip gray' : 'chip';
    s.textContent = label;
    meta.appendChild(s);
  };
  if (d.doi) add(`DOI ${d.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')}`);
  if (d.authors && d.authors.length) add(`${d.authors.length} 位作者`);
  if (d.date) add(d.date.slice(0, 10));
  if (d.abstract) add('含摘要');
  if (d.journal) add(d.journal, true);
  else if (d.siteName) add(d.siteName, true);
  if (d.text) add(`${d.text.length.toLocaleString()} 字摘要`, true);
}

function showError(msg) {
  const el = $('error');
  el.textContent = msg;
  el.hidden = !msg;
}

async function init() {
  const store = await chrome.storage.local.get(['siteUrl', 'projects', 'lastProject']);
  $('siteUrl').value = store.siteUrl || DEFAULT_SITE;

  const select = $('project');
  const projects = Array.isArray(store.projects) ? store.projects : [];
  for (const p of projects) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    select.appendChild(opt);
  }
  if (store.lastProject && projects.some((p) => p.id === store.lastProject)) select.value = store.lastProject;
  $('projectsHint').hidden = projects.length > 0;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  scraped = { title: (tab && tab.title) || '', url: (tab && tab.url) || '', authors: [], text: '' };
  try {
    if (tab && tab.id != null && /^https?:/.test(tab.url || '')) {
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: scrapePage });
      if (res && res.result) scraped = res.result;
    } else {
      showError('此頁面無法擷取內容（瀏覽器內建頁面），只會存入標題與網址。');
    }
  } catch (err) {
    showError('無法讀取此頁面的內容，只會存入標題與網址。');
  }
  $('title').value = scraped.title || scraped.url;
  renderMeta(scraped);
}

async function save() {
  const btn = $('save');
  btn.disabled = true;
  btn.textContent = '傳送中…';
  try {
    let site = ($('siteUrl').value || DEFAULT_SITE).trim();
    if (!/^https?:\/\//.test(site)) throw new Error('Ref-Desk 網址格式不正確');
    if (!site.endsWith('/') && !/\.html?$/.test(site)) site += '/';
    const project = $('project').value;
    const payload = {
      v: 1,
      title: $('title').value.trim() || scraped.title,
      url: scraped.url,
      doi: scraped.doi || undefined,
      authors: scraped.authors && scraped.authors.length ? scraped.authors : undefined,
      date: scraped.date || undefined,
      journal: scraped.journal || undefined,
      volume: scraped.volume || undefined,
      issue: scraped.issue || undefined,
      pages: scraped.pages || undefined,
      publisher: scraped.publisher || undefined,
      siteName: scraped.siteName || undefined,
      lang: scraped.lang || undefined,
      abstract: scraped.abstract || undefined,
      text: $('withText').checked ? scraped.text : undefined,
      project: project || undefined,
    };
    const param = await buildParam(payload);
    await chrome.storage.local.set({ siteUrl: site, lastProject: project });
    const target = new URL(site);
    target.searchParams.set('clip', param);
    await chrome.tabs.create({ url: target.toString() });
    window.close();
  } catch (err) {
    showError(err && err.message ? err.message : String(err));
    btn.disabled = false;
    btn.textContent = '存入 Ref-Desk';
  }
}

$('save').addEventListener('click', save);
init();
