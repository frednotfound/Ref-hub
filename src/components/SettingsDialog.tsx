import { useRef, useState } from 'react';
import { Cloud, CloudOff, Download, HardDrive, LogOut, Monitor, Puzzle, RefreshCw, Smartphone, Upload } from 'lucide-react';
import { clientIdFromEnv } from '../lib/drive';
import { sanitizeLibraryFile } from '../lib/merge';
import { settings, type UiMode } from '../lib/settings';
import { cx, downloadBlob, relativeTime, todayYmd } from '../lib/util';
import { useLibrary } from '../store/library';
import { useSync } from '../store/sync';
import { useToast } from '../store/toast';
import type { LibraryFile } from '../types';
import { Field, Modal } from './ui';
import { askConfirm } from './ConfirmDialog';

interface Props {
  onClose: () => void;
  onOpenStorage: () => void;
  onOpenExtension: () => void;
  uiMode: UiMode;
  onUiMode: (m: UiMode) => void;
}

export default function SettingsDialog({ onClose, onOpenStorage, onOpenExtension, uiMode, onUiMode }: Props) {
  const lib = useLibrary();
  const sync = useSync();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [clientId, setClientId] = useState(settings.getClientId());
  const [proxy, setProxy] = useState(settings.getProxy());
  const [importing, setImporting] = useState<LibraryFile | null>(null);
  const [importMode, setImportMode] = useState<'merge' | 'overwrite'>('merge');

  const exportJson = () => {
    const file = lib.exportFile();
    downloadBlob(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }), `litlib-backup-${todayYmd()}.json`);
    toast(`已匯出 ${file.references.length} 篇文獻與 ${file.projects.length} 個專案（不含 PDF）`, { kind: 'success' });
  };

  const readImport = async (f: File) => {
    try {
      const data = sanitizeLibraryFile(JSON.parse(await f.text()));
      setImporting(data);
    } catch (err) {
      toast(err instanceof Error ? err.message : '檔案格式錯誤', { kind: 'error' });
    }
  };

  const doImport = async () => {
    if (!importing) return;
    if (
      importMode === 'overwrite' &&
      !(await askConfirm({
        title: '覆蓋目前的資料？',
        message: '覆蓋會以備份檔取代目前所有專案與文獻（本機 PDF 會保留給仍存在的文獻）。',
        confirmLabel: '覆蓋匯入',
        danger: true,
      }))
    )
      return;
    try {
      await lib.importLibrary(importing, importMode);
    } catch (err) {
      toast(`匯入失敗：${err instanceof Error ? err.message : String(err)}`, { kind: 'error' });
      return;
    }
    toast(importMode === 'merge' ? '已合併匯入' : '已覆蓋匯入', { kind: 'success' });
    setImporting(null);
  };

  const statusText: Record<typeof sync.status, string> = {
    off: '未啟用',
    idle: sync.lastSync ? `已同步 · ${relativeTime(sync.lastSync)}` : '已連結',
    syncing: '同步中…',
    error: `同步失敗：${sync.error ?? ''}`,
    'needs-auth': '授權已過期，請重新登入',
  };

  return (
    <Modal open onClose={onClose} title="設定" size="md">
      <div className="space-y-6 text-sm">
        {/* 雲端同步 */}
        <section>
          <h3 className="mb-2 flex items-center gap-2 font-semibold">
            <Cloud size={16} /> 跨裝置同步（Google Drive）
          </h3>
          <p className="mb-3 text-xs text-muted">
            只把專案與書目、筆記（library.json）存到你自己 Google Drive 的隱藏應用程式資料夾（appDataFolder），PDF 不會上傳。
            權限僅限 <code>drive.appdata</code>，本網站無法讀取你雲端硬碟的其他檔案。
          </p>
          {!clientIdFromEnv() && (
            <div className="mb-3 flex items-end gap-2">
              <Field label="Google OAuth Client ID" className="flex-1">
                <input className="input font-mono text-xs" placeholder="xxxxx.apps.googleusercontent.com" value={clientId} onChange={(e) => setClientId(e.target.value)} />
              </Field>
              <button
                className="btn-secondary mb-px"
                onClick={() => {
                  settings.setClientId(clientId);
                  sync.refreshClientId();
                  toast('已儲存 Client ID', { kind: 'success' });
                }}
              >
                儲存
              </button>
            </div>
          )}
          <div className="card flex flex-wrap items-center gap-2 p-3">
            {sync.enabled ? <Cloud size={16} className="text-brand-600" /> : <CloudOff size={16} className="text-stone-400" />}
            <span className={cx('flex-1', sync.status === 'error' && 'text-red-600')}>{statusText[sync.status]}</span>
            {sync.enabled ? (
              <>
                <button className="btn-secondary" disabled={sync.status === 'syncing'} onClick={() => void sync.syncNow()}>
                  <RefreshCw size={14} className={sync.status === 'syncing' ? 'animate-spin' : ''} /> 立即同步
                </button>
                <button className="btn-ghost" onClick={() => void sync.signOut()}>
                  <LogOut size={14} /> 登出
                </button>
              </>
            ) : (
              <button className="btn-primary" disabled={!sync.hasClientId} onClick={() => void sync.signIn()}>
                以 Google 帳號登入
              </button>
            )}
          </div>
        </section>

        {/* 備份 */}
        <section>
          <h3 className="mb-2 font-semibold">備份與還原</h3>
          <div className="flex flex-wrap gap-2">
            <button className="btn-secondary" onClick={exportJson}>
              <Download size={15} /> 匯出 .json
            </button>
            <button className="btn-secondary" onClick={() => fileRef.current?.click()}>
              <Upload size={15} /> 匯入 .json
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void readImport(f);
              }}
            />
          </div>
          {importing && (
            <div className="card mt-3 space-y-2 bg-stone-50 p-3">
              <p>
                備份檔包含 {importing.projects.length} 個專案、{importing.references.length} 篇文獻（匯出於{' '}
                {new Date(importing.exportedAt).toLocaleString('zh-TW')}）
              </p>
              <label className="flex items-start gap-2">
                <input type="radio" checked={importMode === 'merge'} onChange={() => setImportMode('merge')} className="mt-1 accent-brand-600" />
                <span>
                  <b>合併</b>：保留目前資料，同一筆以較新的版本為準
                </span>
              </label>
              <label className="flex items-start gap-2">
                <input type="radio" checked={importMode === 'overwrite'} onChange={() => setImportMode('overwrite')} className="mt-1 accent-brand-600" />
                <span>
                  <b>覆蓋</b>：以備份檔完全取代目前的專案與文獻
                </span>
              </label>
              <div className="flex justify-end gap-2">
                <button className="btn-ghost" onClick={() => setImporting(null)}>
                  取消
                </button>
                <button className="btn-primary" onClick={() => void doImport()}>
                  開始匯入
                </button>
              </div>
            </div>
          )}
        </section>

        {/* 介面 */}
        <section>
          <h3 className="mb-2 font-semibold">介面模式</h3>
          <div className="inline-flex rounded-lg border border-line bg-stone-50 p-0.5">
            {(
              [
                ['auto', '自動', null],
                ['desktop', '完整版', Monitor],
                ['mobile', '手機查詢版', Smartphone],
              ] as const
            ).map(([k, label, Icon]) => (
              <button
                key={k}
                className={cx('btn px-3 py-1 text-xs', uiMode === k ? 'bg-surface shadow-sm' : 'text-stone-500')}
                onClick={() => onUiMode(k)}
              >
                {Icon && <Icon size={13} />} {label}
              </button>
            ))}
          </div>
        </section>

        {/* 進階 */}
        <section>
          <h3 className="mb-2 font-semibold">網頁擷取（進階）</h3>
          <p className="mb-2 text-xs text-muted">
            多數網站禁止跨站讀取，直接貼網址時只能建立基本資料；建議改用瀏覽器小工具。若你有自架的 CORS 代理，可填入（用 <code>{'{url}'}</code> 代表目標網址），留空則不使用。
          </p>
          <div className="flex gap-2">
            <input className="input font-mono text-xs" placeholder="https://your-proxy.example/?url={url}" value={proxy} onChange={(e) => setProxy(e.target.value)} />
            <button
              className="btn-secondary"
              onClick={() => {
                settings.setProxy(proxy);
                toast(proxy ? '已設定代理' : '已停用代理', { kind: 'success' });
              }}
            >
              儲存
            </button>
          </div>
        </section>

        <section className="flex flex-wrap gap-2 border-t border-line pt-4">
          <button className="btn-secondary" onClick={onOpenStorage}>
            <HardDrive size={15} /> 儲存空間管理
          </button>
          <button className="btn-secondary" onClick={onOpenExtension}>
            <Puzzle size={15} /> 安裝瀏覽器小工具
          </button>
        </section>

        <p className="text-xs text-muted">Ref-Desk 不使用任何後端或 AI 服務；資料預設只存在這個瀏覽器的 IndexedDB。</p>
      </div>
    </Modal>
  );
}
