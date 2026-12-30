import type { SortItem } from '../contracts.js';

/** The body of a page layout. */
export interface LayoutBody {
  readonly layoutSections: readonly LayoutSectionBody[];
  readonly platformActionList?: { readonly platformActionListItems?: readonly LayoutAction[] } | null;
  readonly quickActionList?: { readonly quickActionListItems?: readonly { readonly quickActionName: string }[] } | null;
  readonly relatedLists?: readonly LayoutRelatedList[];
  readonly excludeButtons?: readonly string[];
}
export interface LayoutSectionBody {
  readonly label: string;
  readonly customLabel?: boolean;
  readonly detailHeading?: boolean;
  readonly editHeading?: boolean;
  readonly style: 'TwoColumnsTopToBottom' | 'TwoColumnsLeftToRight' | 'OneColumn' | 'CustomLinks';
  readonly layoutColumns: readonly { readonly layoutItems?: readonly LayoutItemBody[] | null }[];
}
export interface LayoutItemBody {
  readonly field?: string | null;
  readonly behavior?: 'Edit' | 'Required' | 'Readonly' | null;
  readonly emptySpace?: boolean | null;
}
export interface LayoutAction { readonly actionName: string; readonly actionType: 'StandardButton' | 'QuickAction' | 'CustomButton' | 'ProductivityAction'; readonly sortOrder: number }
export interface LayoutRelatedList {
  readonly relatedList: string;
  /** Its name above the list. Without one it goes by the usual name of the list. */
  readonly label?: string;
  /** What the window behind the button "Manage Campaign Members" shows. */
  readonly manage?: { readonly fields: readonly string[] };
  readonly fields?: readonly string[];
  readonly sortField?: string | null;
  readonly sortOrder?: 'Asc' | 'Desc' | null;
  readonly customButtons?: readonly string[];
  readonly excludeButtons?: readonly string[];
}

/** The usual columns of the window "Manage Campaign Members". */
export const MANAGE_COLUMNS: readonly string[] = ['Name', 'Type', 'Status', 'HasResponded', 'Title', 'CompanyOrAccount', 'Email', 'Phone'];

export interface CompactLayoutBody { readonly label: string; readonly fields: readonly string[] }

export interface PathBody {
  readonly masterLabel: string;
  readonly active: boolean;
  readonly object: string;
  readonly picklistField: string;
  readonly celebrations?: boolean;
  readonly celebrationFrequency?: 'Rarely' | 'Sometimes' | 'Often' | 'Always';
  readonly pathAssistantSteps: readonly { readonly picklistValueName: string; readonly label?: string; readonly fieldNames?: readonly string[]; readonly info?: string | null; readonly celebrate?: boolean }[];
}

export interface LayoutSpot { readonly field: string | null; readonly behavior: 'edit' | 'required' | 'readonly' }
export interface LayoutSection {
  readonly label: string;
  /** Whether its bar shows when reading, and when editing. */
  readonly headingOnDetail: boolean;
  readonly headingOnEdit: boolean;
  /** Which way the Tab key goes. */
  readonly tabOrder: 'leftRight' | 'topDown';
  readonly columns: readonly (readonly LayoutSpot[])[];
}

const BEHAVIOR = { Edit: 'edit', Required: 'required', Readonly: 'readonly' } as const;

/** The sections of a layout, without custom links and without empty sections. */
export function layoutSections(layout: LayoutBody | null | undefined): readonly LayoutSection[] {
  return (layout?.layoutSections ?? []).filter((s) => s.style !== 'CustomLinks').map((s) => ({
    label: s.label, headingOnDetail: s.detailHeading !== false, headingOnEdit: s.editHeading !== false, tabOrder: s.style === 'TwoColumnsLeftToRight' ? 'leftRight' as const : 'topDown' as const,
    columns: s.layoutColumns.map((c) => (c.layoutItems ?? []).filter((i) => i.field || i.emptySpace).map((i): LayoutSpot => ({ field: i.field ?? null, behavior: BEHAVIOR[i.behavior ?? 'Edit'] }))),
  })).filter((s) => s.columns.some((c) => c.length > 0));
}

export const layoutFields = (layout: LayoutBody | null | undefined): readonly string[] => [...new Set(layoutSections(layout).flatMap((s) => s.columns.flat().flatMap((i) => (i.field ? [i.field] : []))))];

export const relatedListSort = (list: LayoutRelatedList): SortItem | null => (list.sortField ? { field: list.sortField, direction: list.sortOrder === 'Desc' ? 'desc' : 'asc' } : null);
