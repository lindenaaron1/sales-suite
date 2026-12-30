import type { DesignListItem } from '../../../../../packages/platform/src/api';
import type { VerticalNavSection } from '../../../ui';
import type { ItemFolder, ReportItemKind } from '../api';

export type ListItem = DesignListItem;
export interface Folder { readonly name: string; readonly label: string; readonly count: number; readonly createdBy: string | null }

const WORDS = { report: 'Reports', dashboard: 'Dashboards' } as const;
export type ViewId = 'recent' | 'mine' | 'all' | 'starred' | 'folders' | `folder:${string}`;
export const showsFolders = (view: ViewId): boolean => view === 'folders';

/** The menu at the left of the Reports and Dashboards tabs. */
export function sectionsOf(kind: ReportItemKind): VerticalNavSection[] {
  const many = WORDS[kind];
  return [
    { id: 'items', label: many.toUpperCase(), items: [{ id: 'recent', label: 'Recent' }, { id: 'mine', label: 'Created by Me' }, { id: 'all', label: `All ${many}` }] },
    { id: 'folders', label: 'FOLDERS', items: [{ id: 'folders', label: 'All Folders' }] },
    { id: 'favorites', label: 'FAVORITES', items: [{ id: 'starred', label: 'All Favorites' }] },
  ];
}
export const titleOf = (kind: ReportItemKind, view: ViewId, folders: readonly Folder[]): string => (view.startsWith('folder:')
  ? folders.find((f) => `folder:${f.name}` === view)?.label ?? view.slice(7)
  : sectionsOf(kind).flatMap((s) => s.items).find((i) => i.id === view)?.label ?? '');

/** The items of one entry of the menu. Recent keeps the order in which they were opened. */
export function itemsOf(items: readonly ListItem[], view: ViewId, me: string, isStarred: (item: ListItem) => boolean): readonly ListItem[] {
  if (view === 'recent') return items.filter((i) => i.viewedAt).sort((a, b) => b.viewedAt!.localeCompare(a.viewedAt!));
  if (view === 'mine') return items.filter((i) => i.createdBy === me);
  if (view === 'starred') return items.filter(isStarred);
  return view.startsWith('folder:') ? items.filter((i) => i.folder === view.slice(7)) : items;
}

/** Every folder there is, and one that only an item still names. */
export function foldersOf(items: readonly ListItem[], known: readonly ItemFolder[] = []): Folder[] {
  const found = new Map<string, Folder>(known.map(({ name, label, createdBy }) => [name, { name, label, createdBy, count: 0 }]));
  for (const { folder, folderLabel } of items) {
    if (!folder) continue;
    const before = found.get(folder) ?? { name: folder, label: folderLabel ?? folder, count: 0, createdBy: null };
    found.set(folder, { ...before, count: before.count + 1 });
  }
  return [...found.values()].sort((a, b) => a.label.localeCompare(b.label));
}

export const matches = (item: ListItem, words: string): boolean => { const w = words.trim().toLowerCase(); return !w || [item.label, item.description, item.folderLabel].some((t) => t?.toLowerCase().includes(w)); };
