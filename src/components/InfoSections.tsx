import { useRef, useState } from 'react';
import { Download, ExternalLink, File as FileIcon, FileImage, FileSpreadsheet, FileText, Loader2, Paperclip, Sparkles, Trash2, Upload } from 'lucide-react';
import { fetchAbstractByDoi, fetchAbstractByTitle } from '../lib/crossref';
import { getPdf } from '../lib/db';
import { ATTACHMENT_LIMIT, AuthError, deleteAttachmentFile, downloadAttachment, uploadAttachment } from '../lib/drive';
import { extractAbstractFromText } from '../lib/pdf';
import { cx, downloadBlob, formatBytes, uid } from '../lib/util';
import { useLibrary } from '../store/library';
import { useSync } from '../store/sync';
import { useToast } from '../store/toast';
import type { Attachment, Reference } from '../types';
import { InlineEditableText } from './InlineEditableText';
import { askConfirm } from './ConfirmDialog';

/* ========================================================================== */
/*  摘要（可編輯 + 自動擷取）                                                     */
/* ========================================================================== */

export function AbstractSection({
  r,
  onSave,
  readOnly,
}: {
  r: Reference;
  onSave: (abstract: string | undefined) => void | Promise<unknown>;
  readOnly?: boolean;
}) {
  const lib = useLibrary();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  /** 依序嘗試：DOI（OpenAlex／Europe PMC）→ PDF 內文 → 以標題搜尋 OpenAlex */
  const autoFetch = async () => {
    setBusy(true);
    try {
      let found: string | null = null;
      if (r.doi) found = await fetchAbstractByDoi(r.doi);
      if (!found && lib.pdfIds.has(r.id)) {
        const text = lib.pdfTexts.get(r.id) ?? (await getPdf(r.id))?.text;
        if (text) found = extractAbstractFromText(text);
      }
      if (!found) found = (await fetchAbstractByTitle(r.title))?.abstract ?? null;
      if (found) {
        await onSave(found);
        toast('已自動擷取摘要', { kind: 'success' });
      } else {
        toast('找不到這篇文獻的摘要，可直接貼上', { kind: 'info' });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <div className="mb-1 flex items-center gap-2">
        <h3 className="section-title">摘要</h3>
        {!readOnly && !r.abstract && (
          <button className="btn-ghost ml-auto px-2 py-0.5 text-xs" disabled={busy} onClick={() => void autoFetch()}>
            {busy ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} 自動擷取
          </button>
        )}
      </div>
      {readOnly ? (
        <p className={cx('text-sm leading-6 whitespace-pre-wrap', !r.abstract && 'text-faint')}>{r.abstract || '（尚無摘要）'}</p>
      ) : (
        <InlineEditableText
          key={`abstract:${r.id}`}
          ariaLabel="摘要"
          value={r.abstract ?? ''}
          multiline
          placeholder="點此貼上或輸入摘要"
          className="text-sm leading-6 text-ink"
          onSave={(v) => onSave(v.trim() || undefined)}
        />
      )}
    </section>
  );
}

/* ========================================================================== */
/*  網址（可編輯 + 開啟）                                                         */
/* ========================================================================== */

export function UrlField({ r, onSave, readOnly }: { r: Reference; onSave: (url: string | undefined) => void | Promise<unknown>; readOnly?: boolean }) {
  const href = r.url && /^https?:\/\//i.test(r.url) ? r.url : r.url ? `https://${r.url}` : '';
  return (
    <div className="flex items-start gap-1">
      <div className="min-w-0 flex-1">
        {readOnly ? (
          r.url ? (
            <a className="text-sm break-all text-accent hover:underline" href={href} target="_blank" rel="noreferrer">
              {r.url}
            </a>
          ) : (
            <span className="text-sm text-faint">—</span>
          )
        ) : (
          <InlineEditableText
            key={`url:${r.id}`}
            ariaLabel="網址"
            value={r.url ?? ''}
            placeholder="https://"
            className="text-sm break-all text-accent"
            onSave={(v) => onSave(v.trim() || undefined)}
          />
        )}
      </div>
      {href && !readOnly && (
        <a className="btn-icon h-7 w-7 shrink-0" href={href} target="_blank" rel="noreferrer" title="開啟網站" aria-label="開啟網站">
          <ExternalLink size={14} />
        </a>
      )}
    </div>
  );
}

/* ========================================================================== */
/*  附件（Google Drive 應用程式資料夾）                                           */
/* ========================================================================== */

function iconFor(mime: string) {
  if (mime.startsWith('image/')) return FileImage;
  if (/sheet|excel|csv/.test(mime)) return FileSpreadsheet;
  if (/pdf|word|document|text/.test(mime)) return FileText;
  return FileIcon;
}

/** 可以在瀏覽器分頁直接預覽的類型 */
const previewable = (mime: string) => /^(image\/|text\/|application\/pdf)/.test(mime);

export function Attachments({ r, readOnly }: { r: Reference; readOnly?: boolean }) {
  const lib = useLibrary();
  const sync = useSync();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<Array<{ key: string; name: string }>>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const list = r.attachments ?? [];
  const signedIn = sync.enabled && sync.status !== 'needs-auth';

  const handleError = (err: unknown) => {
    if (err instanceof AuthError) {
      toast('Google 授權已過期，請重新登入', { kind: 'error', action: { label: '登入', run: () => void sync.signIn() } });
    } else {
      toast(err instanceof Error ? err.message : String(err), { kind: 'error' });
    }
  };

  const upload = async (files: File[]) => {
    for (const file of files) {
      if (file.size > ATTACHMENT_LIMIT) {
        toast(`「${file.name}」超過 100 MB，無法上傳`, { kind: 'error' });
        continue;
      }
      const key = uid();
      setUploading((u) => [...u, { key, name: file.name }]);
      try {
        const att = await uploadAttachment(file, r.id);
        await lib.updateReferences([r.id], (cur) => ({ attachments: [...(cur.attachments ?? []), att] }));
        toast(`已上傳「${file.name}」`, { kind: 'success' });
      } catch (err) {
        handleError(err);
      } finally {
        setUploading((u) => u.filter((x) => x.key !== key));
      }
    }
  };

  const open = async (a: Attachment) => {
    // 先同步開啟分頁，避免下載完成後被瀏覽器的彈出視窗封鎖
    const win = previewable(a.mimeType) ? window.open('', '_blank') : null;
    setBusyId(a.id);
    try {
      const blob = await downloadAttachment(a.id);
      if (win) {
        const url = URL.createObjectURL(new Blob([blob], { type: a.mimeType }));
        win.location.href = url;
        // 新分頁載入需要一點時間，延後釋放
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else {
        downloadBlob(blob, a.name);
      }
    } catch (err) {
      win?.close();
      handleError(err);
    } finally {
      setBusyId(null);
    }
  };

  const save = async (a: Attachment) => {
    setBusyId(a.id);
    try {
      downloadBlob(await downloadAttachment(a.id), a.name);
    } catch (err) {
      handleError(err);
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (a: Attachment) => {
    const ok = await askConfirm({ title: `刪除附件「${a.name}」？`, message: '雲端上的檔案也會一併刪除。', confirmLabel: '刪除附件', danger: true });
    if (!ok) return;
    setBusyId(a.id);
    try {
      await deleteAttachmentFile(a.id);
      await lib.updateReferences([r.id], (cur) => ({ attachments: (cur.attachments ?? []).filter((x) => x.id !== a.id) }));
    } catch (err) {
      handleError(err);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section>
      <div className="mb-1.5 flex items-center gap-2">
        <h3 className="section-title">
          <Paperclip size={12} /> 附件 {list.length || ''}
        </h3>
        {!readOnly && signedIn && (
          <button className="btn-ghost ml-auto px-2 py-0.5 text-xs" onClick={() => input.current?.click()}>
            <Upload size={12} /> 上傳
          </button>
        )}
      </div>

      {!signedIn && !readOnly && (
        <div className="rounded-md border border-dashed border-line px-3 py-2.5 text-xs text-muted">
          連結 Google 帳號後即可上傳附件（存放在你自己的 Google Drive，跨裝置都看得到）。
          {sync.hasClientId ? (
            <button className="ml-1 font-medium text-accent hover:underline" onClick={() => void sync.signIn()}>
              {sync.enabled ? '重新登入' : '登入 Google'}
            </button>
          ) : (
            <span className="ml-1">請先在「設定」填入 Google Client ID。</span>
          )}
        </div>
      )}

      <ul className="space-y-1">
        {list.map((a) => {
          const Icon = iconFor(a.mimeType);
          const busy = busyId === a.id;
          return (
            <li key={a.id} className="group flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-stone-50">
              <Icon size={15} className="shrink-0 text-stone-400" />
              <button
                className="min-w-0 flex-1 truncate text-left text-sm hover:text-accent"
                title={signedIn ? '開啟' : '登入 Google 後可開啟'}
                disabled={!signedIn || busy}
                onClick={() => void open(a)}
              >
                {a.name}
              </button>
              <span className="shrink-0 text-xs text-muted tabular-nums">{formatBytes(a.size)}</span>
              {busy ? (
                <Loader2 size={14} className="shrink-0 animate-spin text-muted" />
              ) : (
                signedIn && (
                  <span className="flex shrink-0 opacity-0 transition group-hover:opacity-100">
                    <button className="btn-icon h-6 w-6" title="下載" aria-label={`下載 ${a.name}`} onClick={() => void save(a)}>
                      <Download size={13} />
                    </button>
                    {!readOnly && (
                      <button className="btn-icon h-6 w-6 hover:text-danger" title="刪除" aria-label={`刪除 ${a.name}`} onClick={() => void remove(a)}>
                        <Trash2 size={13} />
                      </button>
                    )}
                  </span>
                )
              )}
            </li>
          );
        })}
        {uploading.map((u) => (
          <li key={u.key} className="flex items-center gap-2 px-1.5 py-1 text-sm text-muted">
            <Loader2 size={14} className="shrink-0 animate-spin" />
            <span className="truncate">上傳中：{u.name}</span>
          </li>
        ))}
        {signedIn && !list.length && !uploading.length && <li className="px-1.5 text-xs text-muted">尚無附件</li>}
      </ul>

      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          void upload(files);
        }}
      />
    </section>
  );
}
