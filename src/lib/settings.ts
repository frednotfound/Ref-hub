import type { TagColorMap, Tombstone } from '../types';

/** 只存在本機 localStorage 的偏好設定（不同步） */
const K = {
  proxy: 'litlib.proxy',
  uiMode: 'litlib.uiMode',
  split: 'litlib.splitRatio',
  purged: 'litlib.purged',
  sync: 'litlib.sync',
  clientId: 'litlib.gClientId',
  token: 'litlib.gToken',
  sort: 'litlib.sort',
  preview: 'litlib.previewMode',
  tagColors: 'litlib.tagColors',
  pdfCloud: 'litlib.pdfCloud',
} as const;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === undefined || value === null || value === '') localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 隱私模式或空間不足時忽略 */
  }
}

export type UiMode = 'auto' | 'desktop' | 'mobile';
export type SortKey = 'updated' | 'created' | 'year' | 'title';

export interface SyncPrefs {
  enabled: boolean;
  lastSync?: string;
}

export interface StoredToken {
  token: string;
  exp: number;
}

export const settings = {
  getProxy: () => read<string>(K.proxy, ''),
  setProxy: (v: string) => write(K.proxy, v.trim()),
  getUiMode: () => read<UiMode>(K.uiMode, 'auto'),
  setUiMode: (v: UiMode) => write(K.uiMode, v === 'auto' ? null : v),
  getSplit: () => read<number>(K.split, 0.6),
  setSplit: (v: number) => write(K.split, v),
  getTagColors: () => read<TagColorMap>(K.tagColors, { colors: {}, updatedAt: '' }),
  setTagColors: (v: TagColorMap) => write(K.tagColors, v),
  /** 這台裝置是否把 PDF 上傳到 Google Drive */
  getPdfCloud: () => read<boolean>(K.pdfCloud, false),
  setPdfCloud: (v: boolean) => write(K.pdfCloud, v ? true : null),
  getPreview: () => read<boolean>(K.preview, false),
  setPreview: (v: boolean) => write(K.preview, v ? true : null),
  getSort: () => read<SortKey>(K.sort, 'updated'),
  setSort: (v: SortKey) => write(K.sort, v),
  getPurged: () => read<Tombstone[]>(K.purged, []),
  setPurged: (v: Tombstone[]) => {
    const cutoff = Date.now() - 1000 * 60 * 60 * 24 * 180;
    write(K.purged, v.filter((t) => new Date(t.at).getTime() > cutoff));
  },
  addPurged: (items: Tombstone[]) => settings.setPurged([...settings.getPurged(), ...items]),
  getSync: () => read<SyncPrefs>(K.sync, { enabled: false }),
  setSync: (v: SyncPrefs) => write(K.sync, v),
  getClientId: () => read<string>(K.clientId, ''),
  setClientId: (v: string) => write(K.clientId, v.trim()),
  getToken: () => read<StoredToken | null>(K.token, null),
  setToken: (v: StoredToken | null) => write(K.token, v),
};

export const DEFAULT_MATRIX_FIELDS = ['研究對象', '樣本數', '研究方法', '核心結果'];
