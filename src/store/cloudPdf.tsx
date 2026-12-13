import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getDigest, getPdf, getThumb } from '../lib/db';
import { AuthError, downloadAttachment, getValidToken, putAppFile } from '../lib/drive';
import { settings } from '../lib/settings';
import { getThumbnailUrl } from '../lib/thumbnail';
import type { Reference } from '../types';
import { useLibrary } from './library';
import { useSync } from './sync';
import { useToast } from './toast';

/**
 * PDF 雲端同步（Google Drive appDataFolder，與書目同步同一個權限）
 *
 * - 開關只影響「這台裝置要不要上傳」；任何已登入的裝置都能下載雲端上的 PDF。
 * - 上傳：PDF ＋ 第 1 頁縮圖。PDF 被 PDF-editor 修改後會覆蓋同一個雲端檔案。
 * - 下載：按需。其他裝置先顯示雲端縮圖（約 20–40 KB），點了才下載完整 PDF。
 */

export interface UploadProgress {
  total: number;
  done: number;
  current?: string;
  error?: string;
}

export interface CloudPdfApi {
  enabled: boolean;
  setEnabled: (v: boolean) => void;
  /** 已登入 Google 且授權有效 */
  signedIn: boolean;
  /** 有 PDF、但雲端還沒有最新版本的篇數 */
  pendingCount: number;
  progress: UploadProgress | null;
  downloading: Set<string>;
  /** 從雲端下載 PDF 到這台裝置；成功回傳 true */
  downloadPdf: (r: Reference) => Promise<boolean>;
  /** 從雲端下載 paper-digest 摘要 PDF；下載中的 key 為 `digest:<refId>` */
  downloadDigest: (r: Reference) => Promise<boolean>;
  /** 縮圖：本機有就用本機，否則從雲端下載縮圖 */
  thumbnailUrl: (r: Reference) => Promise<string | null>;
}

const CloudPdfContext = createContext<CloudPdfApi | null>(null);

export function useCloudPdf(): CloudPdfApi {
  const ctx = useContext(CloudPdfContext);
  if (!ctx) throw new Error('useCloudPdf 必須在 CloudPdfProvider 內使用');
  return ctx;
}

/** 本機有摘要 PDF，且雲端沒有副本或副本較舊 */
function needsDigestUpload(r: Reference, hasLocal: boolean): boolean {
  if (!hasLocal || r.deletedAt || !r.digest) return false;
  return !r.digest.cloud || r.digest.cloud.updatedAt < r.digest.updatedAt;
}

type Job = { kind: 'pdf' | 'digest'; ref: Reference };
const jobKey = (j: Job) => `${j.kind}:${j.ref.id}`;

/** 本機有 PDF，且雲端沒有副本或副本較舊 */
function needsUpload(r: Reference, hasLocal: boolean): boolean {
  if (!hasLocal || r.deletedAt) return false;
  if (!r.cloudPdf) return true;
  return Boolean(r.pdfUpdatedAt && r.cloudPdf.updatedAt < r.pdfUpdatedAt);
}

export function CloudPdfProvider({ children }: { children: ReactNode }) {
  const lib = useLibrary();
  const sync = useSync();
  const toast = useToast();
  const libRef = useRef(lib);
  libRef.current = lib;

  const [enabled, setEnabledState] = useState(() => settings.getPdfCloud());
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [downloading, setDownloading] = useState<Set<string>>(new Set());
  const running = useRef(false);
  /** 這次開啟網頁期間上傳失敗的文獻，不重複嘗試，避免無限重試 */
  const failed = useRef(new Set<string>());

  const signedIn = sync.enabled && sync.status !== 'needs-auth' && Boolean(getValidToken());

  const pendingCount = useMemo(
    () =>
      lib.active.filter((r) => needsUpload(r, lib.pdfIds.has(r.id))).length +
      lib.active.filter((r) => needsDigestUpload(r, lib.digestIds.has(r.id))).length,
    [lib.active, lib.pdfIds, lib.digestIds],
  );

  const setEnabled = useCallback((v: boolean) => {
    settings.setPdfCloud(v);
    setEnabledState(v);
    failed.current.clear();
  }, []);

  /** 逐篇上傳（一次只傳一篇，避免佔滿頻寬） */
  const pump = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    let done = 0;
    try {
      for (;;) {
        const L = libRef.current;
        if (!settings.getPdfCloud() || !getValidToken()) break;
        const queue: Job[] = [
          ...L.active.filter((r) => needsUpload(r, L.pdfIds.has(r.id))).map((ref): Job => ({ kind: 'pdf', ref })),
          ...L.active.filter((r) => needsDigestUpload(r, L.digestIds.has(r.id))).map((ref): Job => ({ kind: 'digest', ref })),
        ].filter((j) => !failed.current.has(jobKey(j)));
        const job = queue[0];
        if (!job) break;
        const next = job.ref;
        setProgress({ total: done + queue.length, done, current: job.kind === 'digest' ? `（摘要）${next.title}` : next.title });
        try {
          if (job.kind === 'digest') {
            const rec = await getDigest(next.id);
            const info = next.digest;
            // 本機摘要比書目記錄的版本舊（別台裝置換過新的摘要）時不覆蓋雲端
            if (!rec || !info || rec.updatedAt < info.updatedAt) {
              failed.current.add(jobKey(job));
              continue;
            }
            const fileId = await putAppFile(
              rec.blob,
              `digest-${next.id}.pdf`,
              'application/pdf',
              { refdeskRef: next.id, kind: 'digest' },
              info.cloud?.fileId,
            );
            await L.updateReferences([next.id], (cur) =>
              cur.digest ? { digest: { ...cur.digest, cloud: { fileId, size: rec.blob.size, updatedAt: rec.updatedAt } } } : null,
            );
            done++;
            continue;
          }
          const rec = await getPdf(next.id);
          // 只上傳「本機就是最新版本」的 PDF：本機版本比雲端舊（例如在別台裝置改過）時不覆蓋
          const outdated =
            (next.cloudPdf && rec && rec.updatedAt <= next.cloudPdf.updatedAt) || (rec && next.pdfUpdatedAt && rec.updatedAt < next.pdfUpdatedAt);
          if (!rec || outdated) {
            failed.current.add(jobKey(job));
            continue;
          }
          const props = { refdeskRef: next.id };
          const fileId = await putAppFile(rec.blob, `pdf-${next.id}.pdf`, 'application/pdf', { ...props, kind: 'pdf' }, next.cloudPdf?.fileId);
          // 縮圖：沒有就先在本機產生一次
          let thumb = await getThumb(next.id);
          if (!thumb) {
            await getThumbnailUrl(next.id);
            thumb = await getThumb(next.id);
          }
          const thumbId = thumb
            ? await putAppFile(thumb.blob, `thumb-${next.id}`, thumb.blob.type || 'image/webp', { ...props, kind: 'thumb' }, next.cloudPdf?.thumbId)
            : next.cloudPdf?.thumbId;
          await L.updateReferences([next.id], (cur) => ({
            cloudPdf: { fileId, thumbId, size: rec.blob.size, updatedAt: rec.updatedAt },
            pdfUpdatedAt: cur.pdfUpdatedAt ?? rec.updatedAt,
            hasPdf: true,
          }));
          done++;
        } catch (err) {
          if (err instanceof AuthError) {
            setProgress((p) => (p ? { ...p, error: 'Google 授權已過期，請重新登入後繼續上傳' } : p));
            return;
          }
          failed.current.add(jobKey(job));
          setProgress((p) => (p ? { ...p, error: `「${next.title}」${job.kind === 'digest' ? '的摘要' : ''}上傳失敗：${err instanceof Error ? err.message : String(err)}` } : p));
        }
      }
      setProgress((p) => (p?.error ? { ...p, current: undefined } : null));
    } finally {
      running.current = false;
    }
  }, []);

  // 開關打開、登入、有新 PDF 或 PDF 被修改時，自動在背景上傳
  useEffect(() => {
    if (enabled && signedIn && lib.ready && pendingCount > 0) void pump();
  }, [enabled, signedIn, lib.ready, pendingCount, lib.pdfVersions, lib.digestVersions, pump]);

  const downloadPdf = useCallback(
    async (r: Reference) => {
      const cloud = r.cloudPdf;
      if (!cloud) return false;
      if (!getValidToken()) {
        toast('請先登入 Google 帳號才能從雲端載入 PDF', { kind: 'error', action: { label: '登入', run: () => void sync.signIn() } });
        return false;
      }
      setDownloading((s) => new Set(s).add(r.id));
      try {
        const blob = await downloadAttachment(cloud.fileId);
        // 沿用雲端版本時間，避免又被當成新版本上傳回去
        await libRef.current.attachPdf(r.id, new Blob([blob], { type: 'application/pdf' }), `${r.title}.pdf`, undefined, { stamp: cloud.updatedAt });
        return true;
      } catch (err) {
        if (err instanceof AuthError) toast('Google 授權已過期，請重新登入', { kind: 'error', action: { label: '登入', run: () => void sync.signIn() } });
        else toast(`雲端 PDF 下載失敗：${err instanceof Error ? err.message : String(err)}`, { kind: 'error' });
        return false;
      } finally {
        setDownloading((s) => {
          const n = new Set(s);
          n.delete(r.id);
          return n;
        });
      }
    },
    [sync, toast],
  );

  const downloadDigest = useCallback(
    async (r: Reference) => {
      const cloud = r.digest?.cloud;
      if (!cloud) return false;
      if (!getValidToken()) {
        toast('請先登入 Google 帳號才能從雲端載入摘要', { kind: 'error', action: { label: '登入', run: () => void sync.signIn() } });
        return false;
      }
      const key = `digest:${r.id}`;
      setDownloading((s) => new Set(s).add(key));
      try {
        const blob = await downloadAttachment(cloud.fileId);
        await libRef.current.attachDigest(r.id, new Blob([blob], { type: 'application/pdf' }), { name: r.digest?.name, stamp: cloud.updatedAt });
        return true;
      } catch (err) {
        if (err instanceof AuthError) toast('Google 授權已過期，請重新登入', { kind: 'error', action: { label: '登入', run: () => void sync.signIn() } });
        else toast(`雲端摘要下載失敗：${err instanceof Error ? err.message : String(err)}`, { kind: 'error' });
        return false;
      } finally {
        setDownloading((s) => {
          const n = new Set(s);
          n.delete(key);
          return n;
        });
      }
    },
    [sync, toast],
  );

  const thumbnailUrl = useCallback(
    (r: Reference) =>
      getThumbnailUrl(
        r.id,
        r.cloudPdf?.thumbId
          ? async () => {
              if (!getValidToken() || !r.cloudPdf?.thumbId) return null;
              try {
                return await downloadAttachment(r.cloudPdf.thumbId);
              } catch {
                return null;
              }
            }
          : undefined,
      ),
    [],
  );

  const api = useMemo<CloudPdfApi>(
    () => ({ enabled, setEnabled, signedIn, pendingCount, progress, downloading, downloadPdf, downloadDigest, thumbnailUrl }),
    [enabled, setEnabled, signedIn, pendingCount, progress, downloading, downloadPdf, downloadDigest, thumbnailUrl],
  );

  return <CloudPdfContext.Provider value={api}>{children}</CloudPdfContext.Provider>;
}
