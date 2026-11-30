import { useEffect, useState, type ReactNode } from 'react';
import { Modal } from './ui';

/**
 * 取代瀏覽器原生的 confirm() 彈窗：外觀與網站一致，手機上會從底部滑出。
 * 用法：if (!(await askConfirm({ title: '…', confirmLabel: '刪除', danger: true }))) return;
 */
export interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  /** 確認按鈕的文字（預設「確定」） */
  confirmLabel?: string;
  /** 破壞性操作：確認按鈕用紅色，且預設焦點放在「取消」避免誤按 Enter */
  danger?: boolean;
}

type Request = ConfirmOptions & { resolve: (ok: boolean) => void };

let show: ((req: Request) => void) | null = null;

export function askConfirm(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (!show) {
      // 尚未掛上 ConfirmHost 時退回原生彈窗，確保功能不會壞
      resolve(window.confirm([opts.title, typeof opts.message === 'string' ? opts.message : ''].filter(Boolean).join('\n')));
      return;
    }
    show({ ...opts, resolve });
  });
}

/** 放在 App 最外層一次即可 */
export function ConfirmHost() {
  const [req, setReq] = useState<Request | null>(null);

  useEffect(() => {
    show = (r) =>
      setReq((cur) => {
        cur?.resolve(false); // 同時只會有一個確認框
        return r;
      });
    return () => {
      show = null;
    };
  }, []);

  const done = (ok: boolean) => {
    req?.resolve(ok);
    setReq(null);
  };

  return (
    <Modal
      open={req !== null}
      onClose={() => done(false)}
      title={req?.title ?? ''}
      size="sm"
      footer={
        <>
          <button className="btn-ghost" autoFocus={req?.danger} onClick={() => done(false)}>
            取消
          </button>
          <button
            className={req?.danger ? 'btn bg-danger text-white shadow-xs hover:bg-red-700' : 'btn-primary'}
            autoFocus={!req?.danger}
            onClick={() => done(true)}
          >
            {req?.confirmLabel ?? '確定'}
          </button>
        </>
      }
    >
      {req?.message && <div className="text-sm leading-6 whitespace-pre-line text-stone-600">{req.message}</div>}
    </Modal>
  );
}
