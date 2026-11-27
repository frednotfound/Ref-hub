import type { ReactNode } from 'react';
import { CheckCircle2, CircleDashed, ClipboardCopy, Download, FolderOpen, Puzzle, ToggleRight } from 'lucide-react';
import { copyText } from '../lib/clipboard';
import { useToast } from '../store/toast';
import { Modal } from './ui';

function Step({ n, title, children, art }: { n: number; title: string; children: ReactNode; art: ReactNode }) {
  return (
    <li className="grid gap-3 sm:grid-cols-[1fr_200px]">
      <div>
        <p className="mb-1 flex items-center gap-2 font-medium">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-600 text-xs text-white">{n}</span>
          {title}
        </p>
        <div className="pl-8 text-sm text-stone-600">{children}</div>
      </div>
      <div className="flex h-28 items-center justify-center rounded-xl border border-line bg-stone-50 p-3">{art}</div>
    </li>
  );
}

/** 模擬瀏覽器畫面的小插圖（純 CSS，不載入圖片） */
const AddressBar = () => (
  <div className="w-full rounded-lg border border-line bg-white p-2 shadow-sm">
    <div className="mb-2 flex gap-1">
      <span className="h-2 w-2 rounded-full bg-red-300" />
      <span className="h-2 w-2 rounded-full bg-amber-300" />
      <span className="h-2 w-2 rounded-full bg-emerald-300" />
    </div>
    <div className="rounded bg-stone-100 px-2 py-1 font-mono text-[11px] text-stone-600">chrome://extensions</div>
  </div>
);

const DevToggle = () => (
  <div className="flex w-full items-center justify-between rounded-lg border border-line bg-white px-3 py-2 text-xs shadow-sm">
    開發人員模式
    <ToggleRight size={26} className="text-brand-600" />
  </div>
);

const LoadUnpacked = () => (
  <div className="w-full space-y-1.5">
    <div className="rounded-md border border-brand-500 bg-brand-50 px-2 py-1 text-center text-xs font-medium text-brand-700">載入未封裝項目</div>
    <div className="flex items-center gap-1 rounded-md border border-line bg-white px-2 py-1 text-xs text-stone-600">
      <FolderOpen size={13} className="text-amber-500" /> extension
    </div>
  </div>
);

export default function ExtensionDialog({ ready, onClose }: { ready: boolean; onClose: () => void }) {
  const toast = useToast();
  return (
    <Modal open onClose={onClose} title="安裝瀏覽器小工具" size="lg">
      <div className="space-y-5">
        <div className={`flex items-center gap-3 rounded-xl p-3 text-sm ${ready ? 'bg-emerald-50 text-emerald-800' : 'bg-stone-100 text-stone-600'}`}>
          {ready ? <CheckCircle2 size={18} /> : <CircleDashed size={18} />}
          {ready ? '已偵測到小工具，可在任何學術網頁點擊外掛圖示一鍵入庫。' : '尚未偵測到小工具。安裝後重新整理此頁即可自動偵測。'}
        </div>

        <p className="text-sm text-muted">
          小工具會讀取目前分頁的標題、網址、<code>citation_doi</code>／<code>citation_author</code>／<code>citation_date</code> 等學術標籤與頁面文字摘要，
          壓縮後透過網址參數交給本網站入庫，不經過任何伺服器。支援 Chrome 與 Edge。
        </p>

        <a className="btn-secondary" href="./litlib-extension.zip" download>
          <Download size={15} /> 下載小工具（zip）
        </a>
        <p className="-mt-3 text-xs text-muted">下載後請先解壓縮；若你是從原始碼部署，也可直接使用專案中的 extension 資料夾。</p>

        <ol className="space-y-4">
          <Step n={1} title="開啟擴充功能頁面" art={<AddressBar />}>
            在網址列輸入 <code>chrome://extensions</code>（Edge 為 <code>edge://extensions</code>）。
            <button
              className="btn-ghost mt-1 px-2 py-1 text-xs"
              onClick={() => void copyText('chrome://extensions').then(() => toast('已複製網址，請貼到網址列', { kind: 'success' }))}
            >
              <ClipboardCopy size={12} /> 複製網址
            </button>
          </Step>
          <Step n={2} title="開啟「開發人員模式」" art={<DevToggle />}>
            在頁面右上角（Edge 為左側）打開「開發人員模式」開關。
          </Step>
          <Step n={3} title="載入未封裝項目" art={<LoadUnpacked />}>
            點選「載入未封裝項目」，選擇解壓縮後的 <code>extension</code> 資料夾。完成後把 <Puzzle size={12} className="inline" /> 圖示釘選在工具列上。
          </Step>
        </ol>
      </div>
    </Modal>
  );
}
