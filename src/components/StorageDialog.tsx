import { useEffect, useMemo, useState } from 'react';
import { Cloud, CloudOff, FileText, HardDrive, Image, Loader2, Scissors, Search, ShieldCheck, StickyNote } from 'lucide-react';
import { openInPdfEditor } from '../lib/bridge';
import { listPdfMeta, listThumbSizes, type PdfMeta } from '../lib/db';
import { cx, formatBytes, safeFilename } from '../lib/util';
import { useCloudPdf } from '../store/cloudPdf';
import { useLibrary } from '../store/library';
import { useSync } from '../store/sync';
import { useToast } from '../store/toast';
import { Modal } from './ui';

const LARGE = 15 * 1024 * 1024;

interface Usage {
  pdf: number;
  thumbs: number;
  text: number;
  data: number;
}

function Switch({ checked, disabled, onChange, label }: { checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-40',
        checked ? 'bg-accent' : 'bg-stone-300',
      )}
    >
      <span className={cx('inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform', checked ? 'translate-x-5' : 'translate-x-0.5')} />
    </button>
  );
}

export default function StorageDialog({ onClose }: { onClose: () => void }) {
  const lib = useLibrary();
  const sync = useSync();
  const cloud = useCloudPdf();
  const toast = useToast();
  const [pdfs, setPdfs] = useState<PdfMeta[] | null>(null);
  const [thumbs, setThumbs] = useState<Map<string, number> | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);

  useEffect(() => {
    void navigator.storage?.persisted?.().then(setPersisted);
    void listPdfMeta().then((list) => setPdfs(list.sort((a, b) => b.size - a.size)));
    void listThumbSizes().then(setThumbs);
  }, [lib.pdfVersions, lib.pdfIds]);

  /** 只計算 Ref-Desk 自己的資料（不含同網域其他工具、也不含離線用的網站程式快取） */
  const usage = useMemo<Usage | null>(() => {
    if (!pdfs || !thumbs) return null;
    let thumbBytes = 0;
    thumbs.forEach((n) => (thumbBytes += n));
    return {
      pdf: pdfs.reduce((s, p) => s + p.size, 0),
      thumbs: thumbBytes,
      text: pdfs.reduce((s, p) => s + p.textBytes, 0),
      data: new Blob([JSON.stringify(lib.exportFile())]).size,
    };
  }, [pdfs, thumbs, lib]);

  const total = usage ? usage.pdf + usage.thumbs + usage.text + usage.data : 0;
  const refOf = (id: string) => lib.references.find((r) => r.id === id);
  const titleOf = (id: string) => refOf(id)?.title ?? '（已刪除的文獻）';
  const inCloud = lib.active.filter((r) => r.cloudPdf);
  const cloudBytes = inCloud.reduce((s, r) => s + (r.cloudPdf?.size ?? 0), 0);

  const rows: Array<{ icon: typeof FileText; label: string; bytes: number }> = usage
    ? [
        { icon: FileText, label: `PDF 檔案（${pdfs?.length ?? 0} 個）`, bytes: usage.pdf },
        { icon: Search, label: 'PDF 全文搜尋索引', bytes: usage.text },
        { icon: Image, label: '預覽縮圖', bytes: usage.thumbs },
        { icon: StickyNote, label: '書目、筆記與設定', bytes: usage.data },
      ]
    : [];

  return (
    <Modal open onClose={onClose} title="儲存空間管理" size="md">
      <div className="space-y-5 text-sm">
        {/* ---------- Ref-Desk 佔用空間 ---------- */}
        <section className="card p-4">
          <div className="mb-2 flex items-center gap-2 font-medium">
            <HardDrive size={16} /> Ref-Desk 在這台裝置佔用的空間
          </div>
          {usage ? (
            <>
              <p className="text-2xl font-semibold tabular-nums">{formatBytes(total)}</p>
              <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-stone-100">
                {rows.map((r, i) => (
                  <div
                    key={r.label}
                    className={['bg-primary', 'bg-stone-400', 'bg-brand-200', 'bg-emerald-500'][i]}
                    style={{ width: `${total ? (r.bytes / total) * 100 : 0}%` }}
                  />
                ))}
              </div>
              <ul className="mt-3 space-y-1.5">
                {rows.map((r, i) => (
                  <li key={r.label} className="flex items-center gap-2">
                    <span className={cx('h-2 w-2 rounded-full', ['bg-primary', 'bg-stone-400', 'bg-brand-200', 'bg-emerald-500'][i])} />
                    <r.icon size={13} className="text-muted" />
                    <span className="flex-1">{r.label}</span>
                    <span className="text-muted tabular-nums">{formatBytes(r.bytes)}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <div className="skeleton h-8 w-32" />
          )}
          <div className="mt-4 flex items-center gap-2 border-t border-line pt-3 text-xs">
            <ShieldCheck size={14} className={persisted ? 'text-success' : 'text-stone-400'} />
            <span className="flex-1">{persisted ? '已啟用永久儲存（瀏覽器不會自動清除）' : '尚未啟用永久儲存，空間不足時瀏覽器可能清除資料'}</span>
            {!persisted && (
              <button
                className="btn-ghost px-2 py-0.5 text-xs"
                onClick={() =>
                  void navigator.storage?.persist?.().then((ok) => {
                    setPersisted(ok);
                    toast(ok ? '已啟用永久儲存' : '瀏覽器未允許（將網站加入主畫面後再試）', { kind: ok ? 'success' : 'info' });
                  })
                }
              >
                申請
              </button>
            )}
          </div>
        </section>

        {/* ---------- PDF 雲端同步 ---------- */}
        <section className="card p-4">
          <div className="flex items-start gap-3">
            {cloud.signedIn ? <Cloud size={18} className="mt-0.5 text-accent" /> : <CloudOff size={18} className="mt-0.5 text-stone-400" />}
            <div className="min-w-0 flex-1">
              <p className="font-medium">PDF 上傳雲端</p>
              <p className="mt-0.5 text-xs text-muted">
                把這台裝置的 PDF 與縮圖存到你的 Google Drive。其他裝置會先顯示縮圖，點開才下載完整 PDF。PDF 會佔用你的 Google 儲存空間。
              </p>
            </div>
            <Switch checked={cloud.enabled && cloud.signedIn} disabled={!cloud.signedIn} onChange={cloud.setEnabled} label="PDF 上傳雲端" />
          </div>

          {!cloud.signedIn ? (
            <div className="mt-3 rounded-md bg-stone-50 px-3 py-2.5 text-xs text-muted">
              目前沒有登入 Google，無法同步。
              {sync.hasClientId ? (
                <button className="ml-1 font-medium text-accent hover:underline" onClick={() => void sync.signIn()}>
                  登入 Google
                </button>
              ) : (
                <span>請先在「設定」填入 Google Client ID 並登入。</span>
              )}
            </div>
          ) : (
            <div className="mt-3 space-y-1 text-xs">
              {cloud.progress?.current ? (
                <p className="flex items-center gap-1.5 text-ink">
                  <Loader2 size={12} className="animate-spin" />
                  上傳中 {cloud.progress.done + 1}／{cloud.progress.total}：<span className="truncate">{cloud.progress.current}</span>
                </p>
              ) : cloud.enabled ? (
                <p className="text-muted">
                  {cloud.pendingCount ? `還有 ${cloud.pendingCount} 篇等待上傳` : '這台裝置的 PDF 都已在雲端'}
                </p>
              ) : (
                cloud.pendingCount > 0 && <p className="text-muted">這台裝置有 {cloud.pendingCount} 篇 PDF 尚未上傳</p>
              )}
              {cloud.progress?.error && <p className="text-danger">{cloud.progress.error}</p>}
              <p className="text-muted">
                雲端共 {inCloud.length} 篇 PDF，約 {formatBytes(cloudBytes)}
              </p>
            </div>
          )}
        </section>

        {/* ---------- PDF 清單 ---------- */}
        <section>
          <p className="mb-2 font-medium">這台裝置上的 PDF（{pdfs?.length ?? '…'}）</p>
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {pdfs?.map((p) => {
              const r = refOf(p.id);
              return (
                <li key={p.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-stone-50">
                  <span className="min-w-0 flex-1 truncate">{titleOf(p.id)}</span>
                  {r?.cloudPdf && r.cloudPdf.updatedAt >= p.updatedAt && (
                    <span title="已在雲端">
                      <Cloud size={13} className="shrink-0 text-accent" />
                    </span>
                  )}
                  <span className={p.size > LARGE ? 'font-medium text-warning tabular-nums' : 'text-muted tabular-nums'}>{formatBytes(p.size)}</span>
                  {p.size > LARGE && (
                    <button
                      className="btn-secondary px-2 py-1 text-xs"
                      onClick={() =>
                        openInPdfEditor(p.id, `${safeFilename(titleOf(p.id))}.pdf`, lib.getPdf(p.id).then((x) => x?.blob), (m, kind) => toast(m, { kind }))
                      }
                    >
                      <Scissors size={12} /> 前往 PDF-editor 壓縮
                    </button>
                  )}
                </li>
              );
            })}
            {pdfs && !pdfs.length && <li className="text-xs text-muted">這台裝置尚未儲存任何 PDF</li>}
          </ul>
        </section>
      </div>
    </Modal>
  );
}
