import { createContext, useContext, type ComponentType, type ReactNode } from 'react';
import type { ExportRequest, ListQuery, RelatedListDef } from '../../../../packages/platform/src/api.js';
import type { MenuEntry } from '../../ui';
import type { ActionWindows } from '../record/actions';

/** What the other parts of the program bring to the shell of an app. Everything may be left out. */
export interface SalesExtensions {
  /** Windows of standard buttons, by the action's target: `Convert`, `AddToCampaign`, `Import`, `FindDup`... */
  readonly windows?: ActionWindows;
  /** Full pages below the app's address, by the first parts of the path: `o/Report/home`, `r/Report`, `data/import`. The longest match wins. */
  readonly pages?: Readonly<Record<string, ComponentType<{ readonly path: string }>>>;
  /** Buttons of a related list, by the list's name, in place of New. They bring their own windows. */
  readonly relatedButtons?: Readonly<Record<string, ComponentType<RelatedButtonsProps>>>;
  /** The window behind Export in a list view. Left out, Export is not shown. */
  readonly exportWindow?: ComponentType<ExportWindowProps>;
  /** More entries of a list view's gear menu. */
  readonly listActions?: (list: { readonly object: string; readonly name: string; readonly query: ListQuery; readonly ids: readonly string[] }) => readonly MenuEntry[];
}
export interface RelatedButtonsProps {
  readonly list: RelatedListDef;
  readonly parent: { readonly object: string; readonly id: string };
}
/** Whether the page layout leaves this standard button on. The Builder's layout editor offers the same names (objects/layouts/related.ts). */
export const hasButton = (list: Pick<RelatedListDef, 'excludeButtons'> | undefined, name: string): boolean => !list?.excludeButtons?.includes(name);
export interface ExportWindowProps {
  readonly object: string;
  readonly title: string;
  readonly source: ExportRequest['source'];
  /** How many records there are in all; null while they are counted. */
  readonly total: number | null;
  /** The ticked rows; empty for none. */
  readonly selected: readonly string[];
  readonly onClose: () => void;
}

const Context = createContext<SalesExtensions>({});
export const ExtensionsProvider = ({ value, children }: { readonly value: SalesExtensions; readonly children: ReactNode }) => <Context.Provider value={value}>{children}</Context.Provider>;
export const useExtensions = (): SalesExtensions => useContext(Context);

/** The page an address belongs to, or null. */
export function pageFor(pages: SalesExtensions['pages'], path: string): ComponentType<{ readonly path: string }> | null {
  const [best] = Object.keys(pages ?? {}).filter((p) => path === p || path.startsWith(`${p}/`)).sort((a, b) => b.length - a.length);
  return best ? pages![best]! : null;
}
