/** What the report engine adds to an answer beyond the first contract. Types only: the screens read them too. */
import type { FieldValue } from '../contracts.js';

export interface ReportColumnInfo {
  readonly name: string;
  readonly label: string;
  readonly type: string;
}

export type ReportChartKind = 'bar' | 'column' | 'line' | 'donut' | 'pie' | 'funnel' | 'scatter' | 'metric' | 'gauge' | 'table';

export interface ReportChartSeries {
  readonly name: string;
  readonly label: string;
  /** One value for each category; null where there is none. */
  readonly values: readonly (number | null)[];
  /** The same values in the chart's Display Units and decimal places. */
  readonly labels: readonly string[];
}

/** A chart, a number, a gauge or a table ready to draw. */
export interface ReportChart {
  readonly kind: ReportChartKind;
  readonly stacked: 'none' | 'stacked' | 'full';
  readonly cumulative: boolean;
  readonly title: string | null;
  readonly subtitle: string | null;
  readonly footer: string | null;
  /** The field of the categories and of the series, for the axis and the legend. */
  readonly categoryLabel: string | null;
  readonly seriesLabel: string | null;
  readonly valueLabel: string;
  readonly valueType: 'currency' | 'percent' | 'number';
  /** `value` is the group's own value, to open the report for that group only. */
  /** `rest`: the small and left-out groups together, which no filter describes. */
  readonly categories: readonly { readonly label: string; readonly value: FieldValue; readonly rest?: true }[];
  readonly series: readonly ReportChartSeries[];
  /** Over every record, not only the groups shown. */
  readonly total: { readonly value: number | null; readonly label: string };
  /** Groups left out by "Maximum Values Displayed". */
  readonly hiddenCategories: number;
  readonly points?: readonly { readonly label: string; readonly group: string | null; readonly x: number; readonly y: number }[];
  readonly xLabel?: string;
  /** Metric and gauge: each range ends at `to`; the last has none. */
  readonly ranges?: readonly { readonly to: number | null; readonly color: string | null }[];
  readonly range?: { readonly min: number; readonly max: number };
  readonly table?: ReportChartTable;
  readonly show: { readonly values: boolean; readonly percentages: boolean; readonly total: boolean };
  readonly legend: 'right' | 'bottom' | 'none';
  readonly reference: number | null;
  readonly palette: string | null;
  readonly theme: 'light' | 'dark' | null;
  readonly link: string | null;
  readonly report: string | null;
}

export interface ReportChartTable {
  readonly columns: readonly ReportColumnInfo[];
  readonly rows: readonly { readonly recordId: string | null; readonly cells: readonly { readonly value: FieldValue; readonly label: string }[] }[];
  readonly totals: readonly (string | null)[];
}

export interface ReportShow {
  readonly details: boolean;
  readonly subtotals: boolean;
  readonly grandTotal: boolean;
  readonly rowCounts: boolean;
}
