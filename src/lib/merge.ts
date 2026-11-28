import type { LibraryFile, Project, Reference, TagColorMap, Tombstone } from '../types';
import { nowIso } from './util';

interface Stamped {
  id: string;
  updatedAt: string;
}

/** 逐筆「最後寫入者勝出」合併，並套用永久刪除墓碑 */
function mergeList<T extends Stamped>(a: T[], b: T[], purged: Map<string, string>): T[] {
  const map = new Map<string, T>();
  for (const item of [...a, ...b]) {
    const cur = map.get(item.id);
    if (!cur || item.updatedAt > cur.updatedAt) map.set(item.id, item);
  }
  return [...map.values()].filter((item) => {
    const at = purged.get(item.id);
    return !at || item.updatedAt > at;
  });
}

function mergeTombstones(a: Tombstone[], b: Tombstone[]): Tombstone[] {
  const map = new Map<string, Tombstone>();
  for (const t of [...a, ...b]) {
    const cur = map.get(t.id);
    if (!cur || t.at > cur.at) map.set(t.id, t);
  }
  return [...map.values()];
}

export interface MergedLibrary {
  projects: Project[];
  references: Reference[];
  purged: Tombstone[];
  tagColors: TagColorMap;
}

const EMPTY_COLORS: TagColorMap = { colors: {}, updatedAt: '' };

export function mergeLibraries(
  local: { projects: Project[]; references: Reference[]; purged: Tombstone[]; tagColors?: TagColorMap },
  remote: Pick<LibraryFile, 'projects' | 'references' | 'purged' | 'tagColors'> | null,
): MergedLibrary {
  const purged = mergeTombstones(local.purged, remote?.purged ?? []);
  const purgedMap = new Map(purged.map((t) => [t.id, t.at]));
  const projects = mergeList(local.projects, remote?.projects ?? [], purgedMap);
  const projectIds = new Set(projects.map((p) => p.id));
  const references = mergeList(local.references, remote?.references ?? [], purgedMap).map((r) =>
    r.projectIds.every((id) => projectIds.has(id)) ? r : { ...r, projectIds: r.projectIds.filter((id) => projectIds.has(id)) },
  );
  const lc = local.tagColors ?? EMPTY_COLORS;
  const rc = remote?.tagColors ?? EMPTY_COLORS;
  const tagColors = rc.updatedAt > lc.updatedAt ? rc : lc;
  return { projects, references, purged, tagColors };
}

/** 用來比較兩份資料是否相同的簽章 */
export function signature(items: Stamped[]): string {
  return items
    .map((i) => `${i.id}:${i.updatedAt}`)
    .sort()
    .join('|');
}

export function toLibraryFile(projects: Project[], references: Reference[], purged: Tombstone[], tagColors?: TagColorMap): LibraryFile {
  return { app: 'litlib', version: 1, exportedAt: nowIso(), projects, references, purged, tagColors };
}

/** 匯入檔案時的基本驗證與欄位補齊 */
export function sanitizeLibraryFile(raw: unknown): LibraryFile {
  const data = raw as Partial<LibraryFile>;
  if (!data || data.app !== 'litlib' || !Array.isArray(data.projects) || !Array.isArray(data.references)) {
    throw new Error('這不是 Ref-Desk 的備份檔');
  }
  const references = data.references.map((r) => ({
    ...r,
    projectIds: Array.isArray(r.projectIds) ? r.projectIds : [],
    authors: Array.isArray(r.authors) ? r.authors : [],
    tags: Array.isArray(r.tags) ? r.tags : [],
    quotes: Array.isArray(r.quotes) ? r.quotes : [],
    matrix: r.matrix && typeof r.matrix === 'object' ? r.matrix : {},
    notes: typeof r.notes === 'string' ? r.notes : '',
    year: r.year ? String(r.year) : '',
    status: r.status ?? 'unread',
    language: r.language ?? 'en',
    type: r.type ?? 'journal',
    hasPdf: Boolean(r.hasPdf),
    deletedAt: r.deletedAt ?? null,
    updatedAt: r.updatedAt ?? nowIso(),
    createdAt: r.createdAt ?? nowIso(),
  })) as Reference[];
  return {
    app: 'litlib',
    version: 1,
    exportedAt: data.exportedAt ?? nowIso(),
    projects: data.projects as Project[],
    references,
    purged: Array.isArray(data.purged) ? data.purged : [],
    tagColors: data.tagColors && typeof data.tagColors === 'object' && data.tagColors.colors ? data.tagColors : undefined,
  };
}
