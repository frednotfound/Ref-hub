/**
 * Google Drive appDataFolder 同步（Google Identity Services 純前端 OAuth2）。
 * 只同步 projects 與 references（library.json），不同步 PDF。
 */
import type { Attachment, LibraryFile } from '../types';
import { settings } from './settings';

const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const FILE_NAME = 'library.json';
const GIS_SRC = 'https://accounts.google.com/gsi/client';

interface TokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  requestAccessToken: (overrides?: { prompt?: string }) => void;
}

interface GoogleOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (resp: TokenResponse) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }) => TokenClient;
  revoke: (token: string, done?: () => void) => void;
}

declare global {
  interface Window {
    google?: { accounts?: { oauth2?: GoogleOAuth2 } };
  }
}

export function getClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || settings.getClientId();
}

export const clientIdFromEnv = (): boolean => Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID);

let gisPromise: Promise<GoogleOAuth2> | null = null;
function loadGis(): Promise<GoogleOAuth2> {
  if (window.google?.accounts?.oauth2) return Promise.resolve(window.google.accounts.oauth2);
  if (!gisPromise) {
    gisPromise = new Promise<GoogleOAuth2>((resolve, reject) => {
      const s = document.createElement('script');
      s.src = GIS_SRC;
      s.async = true;
      s.onload = () => {
        const o = window.google?.accounts?.oauth2;
        if (o) resolve(o);
        else reject(new Error('Google 登入元件載入失敗'));
      };
      s.onerror = () => {
        gisPromise = null;
        reject(new Error('無法載入 Google 登入元件（請檢查網路）'));
      };
      document.head.appendChild(s);
    });
  }
  return gisPromise;
}

export function getValidToken(): string | null {
  const t = settings.getToken();
  if (!t) return null;
  if (Date.now() > t.exp - 60_000) return null;
  return t.token;
}

/** 必須由使用者點擊觸發（會開啟 Google 授權視窗） */
export async function signIn(prompt: '' | 'consent' | 'select_account' = ''): Promise<string> {
  const clientId = getClientId();
  if (!clientId) throw new Error('尚未設定 Google OAuth Client ID');
  const oauth2 = await loadGis();
  return new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || '授權失敗'));
          return;
        }
        const exp = Date.now() + Number(resp.expires_in ?? 3600) * 1000;
        settings.setToken({ token: resp.access_token, exp });
        resolve(resp.access_token);
      },
      error_callback: (err) => reject(new Error(err.message || err.type || '授權視窗已關閉')),
    });
    client.requestAccessToken({ prompt });
  });
}

export async function signOut(): Promise<void> {
  const t = settings.getToken();
  settings.setToken(null);
  if (t?.token) {
    try {
      const oauth2 = await loadGis();
      oauth2.revoke(t.token);
    } catch {
      /* ignore */
    }
  }
}

export class AuthError extends Error {}

async function driveFetch(token: string, url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` },
  });
  if (res.status === 401 || res.status === 403) {
    settings.setToken(null);
    throw new AuthError('Google 授權已過期，請重新登入');
  }
  if (!res.ok) throw new Error(`Google Drive 錯誤 ${res.status}`);
  return res;
}

export interface RemoteLibrary {
  fileId: string;
  data: LibraryFile | null;
  modifiedTime?: string;
}

export async function downloadLibrary(token: string): Promise<RemoteLibrary | null> {
  const q = encodeURIComponent(`name='${FILE_NAME}' and trashed=false`);
  const list = await driveFetch(
    token,
    `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,modifiedTime)&orderBy=modifiedTime desc&pageSize=5`,
  );
  const { files } = (await list.json()) as { files?: Array<{ id: string; modifiedTime?: string }> };
  const file = files?.[0];
  if (!file) return null;
  const res = await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`);
  let data: LibraryFile | null = null;
  try {
    const parsed = (await res.json()) as LibraryFile;
    if (parsed && parsed.app === 'litlib') data = parsed;
  } catch {
    data = null;
  }
  return { fileId: file.id, data, modifiedTime: file.modifiedTime };
}

export async function uploadLibrary(token: string, lib: LibraryFile, fileId?: string): Promise<string> {
  const body = JSON.stringify(lib);
  if (fileId) {
    await driveFetch(token, `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    return fileId;
  }
  const boundary = `litlib${Math.random().toString(36).slice(2)}`;
  const metadata = { name: FILE_NAME, parents: ['appDataFolder'], mimeType: 'application/json' };
  const multipart =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--`;
  const res = await driveFetch(token, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body: multipart,
  });
  const json = (await res.json()) as { id: string };
  return json.id;
}

/* -------------------------------------------------------------------------- */
/*  附件：存在使用者 Google Drive 的 appDataFolder（與同步共用同一個權限）        */
/* -------------------------------------------------------------------------- */

export const ATTACHMENT_LIMIT = 100 * 1024 * 1024;
const SIMPLE_LIMIT = 5 * 1024 * 1024;

function requireToken(): string {
  const token = getValidToken();
  if (!token) throw new AuthError('請先登入 Google 帳號');
  return token;
}

/** 在 appDataFolder 建立檔案：5 MB 以下用 multipart，較大的檔案用可續傳上傳 */
async function createAppFile(blob: Blob, name: string, mimeType: string, appProperties: Record<string, string>): Promise<string> {
  const token = requireToken();
  const metadata = { name, parents: ['appDataFolder'], mimeType, appProperties };
  if (blob.size > SIMPLE_LIMIT) {
    const init = await driveFetch(token, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mimeType },
      body: JSON.stringify(metadata),
    });
    const location = init.headers.get('Location');
    if (location) {
      const res = await fetch(location, { method: 'PUT', headers: { 'Content-Type': mimeType }, body: blob });
      if (!res.ok) throw new Error(`上傳失敗（${res.status}）`);
      return ((await res.json()) as { id: string }).id;
    }
    // 瀏覽器拿不到可續傳網址時，退回 multipart
  }
  const boundary = `refdesk${Math.random().toString(36).slice(2)}`;
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    blob,
    `\r\n--${boundary}--`,
  ]);
  const res = await driveFetch(token, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  return ((await res.json()) as { id: string }).id;
}

/** 覆蓋既有檔案的內容（檔案 id 不變）；檔案已不存在時回傳 false */
async function updateAppFile(fileId: string, blob: Blob, mimeType: string): Promise<boolean> {
  const token = requireToken();
  const res = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': mimeType },
    body: blob,
  });
  if (res.status === 404) return false;
  if (res.status === 401 || res.status === 403) {
    settings.setToken(null);
    throw new AuthError('Google 授權已過期，請重新登入');
  }
  if (!res.ok) throw new Error(`上傳失敗（${res.status}）`);
  return true;
}

/** 建立或覆蓋 appDataFolder 中的檔案，回傳檔案 id */
export async function putAppFile(
  blob: Blob,
  name: string,
  mimeType: string,
  appProperties: Record<string, string>,
  existingId?: string,
): Promise<string> {
  if (existingId && (await updateAppFile(existingId, blob, mimeType))) return existingId;
  return createAppFile(blob, name, mimeType, appProperties);
}

/** 上傳附件；檔名加上文獻 id 前綴，避免與 library.json 撞名 */
export async function uploadAttachment(file: File, refId: string): Promise<Attachment> {
  if (file.size > ATTACHMENT_LIMIT) throw new Error('單一附件上限 100 MB');
  const mimeType = file.type || 'application/octet-stream';
  const id = await createAppFile(file, `att-${refId}-${file.name}`, mimeType, { litlibRef: refId, litlibName: file.name.slice(0, 100) });
  return { id, name: file.name, size: file.size, mimeType, uploadedAt: new Date().toISOString() };
}

/** 下載 appDataFolder 中的檔案（附件、雲端 PDF、縮圖共用） */
export async function downloadAttachment(fileId: string): Promise<Blob> {
  const token = requireToken();
  const res = await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`);
  return res.blob();
}

/** 刪除 appDataFolder 中的檔案（附件、雲端 PDF、縮圖共用） */
export async function deleteAttachmentFile(fileId: string): Promise<void> {
  const token = requireToken();
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  // 404：雲端已經沒有這個檔案，視為刪除成功
  if (!res.ok && res.status !== 404) {
    if (res.status === 401 || res.status === 403) throw new AuthError('Google 授權已過期，請重新登入');
    throw new Error(`刪除失敗（${res.status}）`);
  }
}
