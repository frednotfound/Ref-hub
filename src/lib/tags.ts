import type { TagColor } from '../types';

/**
 * 標籤顏色：低飽和、淺底深字，長時間閱讀不刺眼。
 * class 字串需完整寫出，Tailwind 才掃描得到。
 */
export const TAG_COLORS: Array<{ key: TagColor; label: string; chip: string; dot: string }> = [
  { key: 'slate', label: '灰', chip: 'bg-slate-100 text-slate-700 ring-slate-200', dot: 'bg-slate-400' },
  { key: 'blue', label: '藍', chip: 'bg-blue-50 text-blue-700 ring-blue-200', dot: 'bg-blue-500' },
  { key: 'teal', label: '青', chip: 'bg-teal-50 text-teal-700 ring-teal-200', dot: 'bg-teal-500' },
  { key: 'green', label: '綠', chip: 'bg-green-50 text-green-700 ring-green-200', dot: 'bg-green-500' },
  { key: 'amber', label: '黃', chip: 'bg-amber-50 text-amber-800 ring-amber-200', dot: 'bg-amber-400' },
  { key: 'orange', label: '橘', chip: 'bg-orange-50 text-orange-700 ring-orange-200', dot: 'bg-orange-400' },
  { key: 'red', label: '紅', chip: 'bg-red-50 text-red-700 ring-red-200', dot: 'bg-red-500' },
  { key: 'pink', label: '粉', chip: 'bg-pink-50 text-pink-700 ring-pink-200', dot: 'bg-pink-400' },
  { key: 'purple', label: '紫', chip: 'bg-purple-50 text-purple-700 ring-purple-200', dot: 'bg-purple-500' },
];

const BY_KEY = new Map(TAG_COLORS.map((c) => [c.key, c]));

/** 新標籤的預設顏色：依名稱雜湊，讓同名標籤在各裝置顏色一致 */
export function autoColor(name: string): TagColor {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return TAG_COLORS[1 + (h % (TAG_COLORS.length - 1))].key; // 跳過灰色
}

export function colorStyle(color: TagColor) {
  return BY_KEY.get(color) ?? TAG_COLORS[0];
}

/** 標籤名稱標準化：去頭尾空白與開頭的 #，壓縮空白 */
export function cleanTag(raw: string): string {
  return raw.replace(/^[#＃]+/, '').replace(/\s+/g, ' ').trim().slice(0, 40);
}
