import { useEffect, useState } from 'react';
import { cx } from '../lib/util';
import { useCloudPdf } from '../store/cloudPdf';
import type { Reference } from '../types';

/** 雲端縮圖（本機沒有 PDF 時，先顯示第 1 頁讓使用者確認） */
export function CloudThumb({ r, onClick, className }: { r: Reference; onClick?: () => void; className?: string }) {
  const cloud = useCloudPdf();
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    void cloud.thumbnailUrl(r).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [cloud, r]);
  if (url === null) return null;
  return (
    <button className={cx('preview-thumb block overflow-hidden', className ?? 'w-48')} onClick={onClick} disabled={!onClick} title="點縮圖下載並開啟 PDF">
      {url ? <img src={url} alt="PDF 第 1 頁" className="block w-full" draggable={false} /> : <div className="skeleton aspect-[1/1.3] w-full rounded-none" />}
    </button>
  );
}
