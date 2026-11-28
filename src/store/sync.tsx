import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as drive from '../lib/drive';
import { mergeLibraries, signature, toLibraryFile } from '../lib/merge';
import { settings } from '../lib/settings';
import { nowIso } from '../lib/util';
import type { LibraryFile, Tombstone } from '../types';
import { useLibrary } from './library';
import { useToast } from './toast';

export type SyncStatus = 'off' | 'idle' | 'syncing' | 'error' | 'needs-auth';

export interface SyncApi {
  status: SyncStatus;
  enabled: boolean;
  lastSync?: string;
  error?: string;
  hasClientId: boolean;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  syncNow: () => Promise<void>;
  refreshClientId: () => void;
}

const SyncContext = createContext<SyncApi | null>(null);

export function useSync(): SyncApi {
  const ctx = useContext(SyncContext);
  if (!ctx) throw new Error('useSync 必須在 SyncProvider 內使用');
  return ctx;
}

const libSig = (f: Pick<LibraryFile, 'projects' | 'references'>) => `${signature(f.projects)}#${signature(f.references)}`;
const tombSig = (t: Tombstone[] | undefined) => (t ?? []).map((x) => `${x.id}:${x.at}`).sort().join('|');

export function SyncProvider({ children }: { children: ReactNode }) {
  const lib = useLibrary();
  const toast = useToast();
  const libRef = useRef(lib);
  libRef.current = lib;

  const initial = settings.getSync();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [lastSync, setLastSync] = useState<string | undefined>(initial.lastSync);
  const [status, setStatus] = useState<SyncStatus>(initial.enabled ? (drive.getValidToken() ? 'idle' : 'needs-auth') : 'off');
  const [error, setError] = useState<string>();
  const [hasClientId, setHasClientId] = useState(Boolean(drive.getClientId()));

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const busy = useRef(false);
  const again = useRef(false);
  const fileId = useRef<string | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRun = useRef(0);

  const doSync = useCallback(async (): Promise<void> => {
    if (!enabledRef.current) return;
    const token = drive.getValidToken();
    if (!token) {
      setStatus('needs-auth');
      return;
    }
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    setStatus('syncing');
    setError(undefined);
    try {
      const remote = await drive.downloadLibrary(token);
      const local = libRef.current.exportFile();
      const merged = mergeLibraries(
        { projects: local.projects, references: local.references, purged: local.purged ?? [], tagColors: local.tagColors },
        remote?.data ?? null,
      );
      const mergedSig = libSig(merged);
      const colorsChanged = merged.tagColors.updatedAt !== (local.tagColors?.updatedAt ?? '');
      if (mergedSig !== libSig(local) || colorsChanged) await libRef.current.applyMerged(merged);
      else settings.setPurged(merged.purged);

      const remoteSame =
        remote?.data &&
        libSig(remote.data) === mergedSig &&
        tombSig(remote.data.purged) === tombSig(merged.purged) &&
        (remote.data.tagColors?.updatedAt ?? '') === merged.tagColors.updatedAt;
      if (!remoteSame) {
        fileId.current = await drive.uploadLibrary(
          token,
          toLibraryFile(merged.projects, merged.references, merged.purged, merged.tagColors),
          remote?.fileId ?? fileId.current,
        );
      }
      const at = nowIso();
      setLastSync(at);
      settings.setSync({ enabled: true, lastSync: at });
      setStatus('idle');
      lastRun.current = Date.now();
    } catch (err) {
      if (err instanceof drive.AuthError) setStatus('needs-auth');
      else {
        setStatus('error');
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      busy.current = false;
      if (again.current) {
        again.current = false;
        setTimeout(() => void doSync(), 500);
      }
    }
  }, []);

  const schedule = useCallback(
    (delay = 3000) => {
      if (!enabledRef.current) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void doSync(), delay);
    },
    [doSync],
  );

  // 本機資料變更 → 背景同步（防抖）
  const { subscribe } = lib;
  useEffect(() => subscribe(() => schedule()), [subscribe, schedule]);

  // 啟動：本機畫面先出現，再於背景靜默比對雲端
  useEffect(() => {
    if (lib.ready && enabled) schedule(300);
  }, [lib.ready, enabled, schedule]);

  // 回到前景時檢查雲端更新（手機查詢情境）
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible' && enabledRef.current && Date.now() - lastRun.current > 30_000) schedule(200);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [schedule]);

  const signIn = useCallback(async () => {
    try {
      await drive.signIn(settings.getSync().lastSync ? '' : 'consent');
      setEnabled(true);
      enabledRef.current = true;
      settings.setSync({ enabled: true, lastSync: settings.getSync().lastSync });
      await doSync();
      toast('已連結 Google 雲端同步', { kind: 'success' });
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), { kind: 'error' });
    }
  }, [doSync, toast]);

  const signOut = useCallback(async () => {
    await drive.signOut();
    setEnabled(false);
    enabledRef.current = false;
    settings.setSync({ enabled: false });
    setStatus('off');
    setLastSync(undefined);
  }, []);

  const syncNow = useCallback(async () => {
    if (!drive.getValidToken()) {
      await signIn();
      return;
    }
    await doSync();
  }, [doSync, signIn]);

  const refreshClientId = useCallback(() => setHasClientId(Boolean(drive.getClientId())), []);

  const api = useMemo<SyncApi>(
    () => ({ status, enabled, lastSync, error, hasClientId, signIn, signOut, syncNow, refreshClientId }),
    [status, enabled, lastSync, error, hasClientId, signIn, signOut, syncNow, refreshClientId],
  );

  return <SyncContext.Provider value={api}>{children}</SyncContext.Provider>;
}
