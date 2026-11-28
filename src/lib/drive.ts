/**
 * Google Drive appDataFolder 同步（Google Identity Services 純前端 OAuth2）。
 * 只同步 projects 與 references（library.json），不同步 PDF。
 */
import type { LibraryFile } from '../types';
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
