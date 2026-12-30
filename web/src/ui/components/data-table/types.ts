import type { ReactNode } from 'react';
import type { MenuEntry } from '../menu';

export type SortDirection = 'asc' | 'desc';
export interface Sort { readonly column: string; readonly direction: SortDirection }

export interface CellEditorProps<R> {
  readonly row: R;
  readonly value: unknown;
  readonly onChange: (value: unknown) => void;
  /** Keeps the value and closes. Leaving the cell or pressing Enter does the same. */
  readonly commit: () => void;
  readonly cancel: () => void;
}

export interface Column<R> {
  readonly id: string;
  readonly label: string;
  /** What the cell shows. */
  readonly render: (row: R, index: number) => ReactNode;
  /** The plain text, shown in full on hover when it is cut off. */
  readonly text?: (row: R) => string;
  readonly width?: number;
  readonly minWidth?: number;
  readonly align?: 'left' | 'center' | 'right';
  /** Where the values stand when that is not where the title does. */
  readonly cellAlign?: 'left' | 'center' | 'right';
  readonly sortable?: boolean;
  /** More entries in the header's menu, after sort and wrap. */
  readonly menu?: readonly MenuEntry[];
  /** Turns the header's menu off. */
  readonly noMenu?: boolean;
  readonly wrap?: boolean;
  readonly helpText?: string;
  /** With `value` and `editor` the cell can be changed in place. */
  readonly editable?: (row: R) => boolean;
  readonly value?: (row: R) => unknown;
  readonly editor?: (props: CellEditorProps<R>) => ReactNode;
}

/** Changes not saved yet: row id, then column id. The cells are yellow. */
export type Drafts = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

export interface DataTableProps<R> {
  readonly label: string;
  readonly columns: ReadonlyArray<Column<R>>;
  readonly rows: readonly R[];
  readonly rowId: (row: R) => string;
  readonly sort?: Sort | null;
  readonly onSort?: (sort: Sort) => void;
  readonly selected?: readonly string[];
  readonly onSelectedChange?: (ids: string[]) => void;
  readonly rowNumbers?: boolean;
  readonly rowActions?: (row: R) => readonly MenuEntry[];
  /** Column widths the person set, by column id. */
  readonly widths?: Readonly<Record<string, number>>;
  readonly onWidthsChange?: (widths: Record<string, number>) => void;
  readonly onWrapChange?: (column: string, wrap: boolean) => void;
  readonly drafts?: Drafts;
  readonly errors?: Readonly<Record<string, string>>;
  readonly onEdit?: (rowId: string, column: string, value: unknown) => void;
  /** "100%" fills the parent, which then needs a height. Without a height the table grows and nothing is left out. */
  readonly height?: number | string;
  readonly rowHeight?: number;
  /** Near the end of the rows: load the next 50. */
  readonly onEnd?: () => void;
  readonly loading?: boolean;
  readonly empty?: ReactNode;
  /** The row whose record is open. */
  readonly activeRow?: string | null;
  readonly className?: string;
}
