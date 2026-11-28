import { useEffect, useState } from 'react';
import { HardDrive, Scissors, ShieldCheck } from 'lucide-react';
import { openInPdfEditor } from '../lib/bridge';
import { listPdfMeta, type PdfMeta } from '../lib/db';
import { formatBytes, safeFilename } from '../lib/util';
import { useLibrary } from '../store/library';
import { useToast } from '../store/toast';
import { Modal } from './ui';

const LARGE = 15 * 1024 * 1024;

export default function StorageDialog({ onClose }: { onClose: () => void }) {
  const lib = useLibrary();
  const toast = useToast();
  const [est, setEst] = useState<{ usage: number; quota: number } | null>(null);
  const [pdfs, setPdfs] = useState<PdfMeta[] | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);

  useEffect(() => {
    void navigator.storage?.estimate?.().then((e) => setEst({ usage: e.usage ?? 0, quota: e.quota ?? 0 }));
    void navigator.storage?.persisted?.().then(setPersisted);
    void listPdfMeta().then((list) => setPdfs(list.sort((a, b) => b.size - a.size)));
  }, [lib.pdfVersions, lib.pdfIds]);

  const totalPdf = pdfs?.reduce((s, p) => s + p.size, 0) ?? 0;
  const titleOf = (id: string) => lib.references.find((r) => r.id === id)?.title ?? '（已刪除的文獻）';

  return (
    <Modal open onClose={onClose} title="儲存空間管理" size="md">
      <div className="space-y-4 text-sm">
        <div className="card p-4">
          <div className="mb-2 flex items-center gap-2 font-medium">
            <HardDrive size={16} /> 本機 IndexedDB 使用量
          </div>
          {est ? (
            <>
              <p className="text-2xl font-semibold tabular-nums">
                {(est.usage / 1024 / 1024).toFixed(1)} <span className="text-base font-normal text-muted">MB</span>
              </p>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-stone-100">
                <div className="h-full bg-brand-500" style={{ width: `${Math.min(100, (est.usage / Math.max(est.quota, 1)) * 100)}%` }} />
              </div>
              <p className="mt-1 text-xs text-muted">
                其中 PDF 共 {formatBytes(totalPdf)}；瀏覽器配額約 {formatBytes(est.quota)}
              </p>
            </>
          ) : (
            <div className="skeleton h-8 w-32" />
          )}
          <div className="mt-3 flex items-center gap-2 text-xs">
            <ShieldCheck size={14} className={persisted ? 'text-emerald-600' : 'text-stone-400'} />
            {persisted ? '已啟用永久儲存（瀏覽器不會自動清除）' : '尚未啟用永久儲存，空間不足時瀏覽器可能清除資料'}
            {!persisted && (
              <button
                className="btn-ghost ml-auto px-2 py-0.5 text-xs"
                onClick={() =>
                  void navigator.storage?.persist?.().then((ok) => {
                    setPersisted(ok);
                    toast(ok ? '已啟用永久儲存' : '瀏覽器未允許（將網站加入書籤或安裝成 App 後再試）', { kind: ok ? 'success' : 'info' });
                  })
                }
              >
                申請
              </button>
            )}
          </div>
        </div>

        <div>
          <p className="mb-2 font-medium">PDF 檔案（{pdfs?.length ?? '…'}）</p>
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {pdfs?.map((p) => (
              <li key={p.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-stone-50">
                <span className="min-w-0 flex-1 truncate">{titleOf(p.id)}</span>
                <span className={p.size > LARGE ? 'font-medium text-amber-700 tabular-nums' : 'text-muted tabular-nums'}>{formatBytes(p.size)}</span>
                {p.size > LARGE && (
                  <button
                    className="btn-secondary px-2 py-1 text-xs"
                    onClick={() => openInPdfEditor(p.id, `${safeFilename(titleOf(p.id))}.pdf`, lib.getPdf(p.id).then((x) => x?.blob), (m, kind) => toast(m, { kind }))}
                  >
                    <Scissors size={12} /> 前往 PDF-editor 壓縮
                  </button>
                )}
              </li>
            ))}
            {pdfs && !pdfs.length && <li className="text-xs text-muted">尚未儲存任何 PDF</li>}
          </ul>
        </div>
      </div>
    </Modal>
  );
}
