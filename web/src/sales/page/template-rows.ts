import type { TemplateRegion } from '../../../../packages/platform/src/page-engine/index.js';

export interface TemplateRow {
  readonly left: readonly (readonly TemplateRegion[])[];
  /** A sidebar beside several rows. */
  readonly side: TemplateRegion | null;
}

/** The rows of a template. On the home page the sidebar reaches down beside the rows on its left, so those are one row. */
export function rowsOf(regions: readonly TemplateRegion[]): readonly TemplateRow[] {
  const numbers = [...new Set(regions.map((r) => r.row))].sort((a, b) => a - b);
  const rows = numbers.map((n) => regions.filter((r) => r.row === n));
  const side = rows[0]?.find((r) => r.name === 'sidebar');
  const wide = (row: readonly TemplateRegion[]): number => row.reduce((sum, r) => (r === side ? sum : sum + r.columns), 0);
  if (side && rows.length > 1 && rows.every((r) => wide(r) + side.columns <= 12)) return [{ left: rows.map((r) => r.filter((x) => x !== side)), side }];
  return rows.map((row) => ({ left: [row], side: null }));
}

/** Two thirds beside one third is not even: at 1536 pixels the columns are 947 and 454, at 1249 they are 775 and 370. */
export function columnsCss(columns: readonly number[]): string {
  if (columns.length === 2 && columns.includes(8) && columns.includes(4)) return columns.map((c) => (c === 8 ? 'calc(66.6667% + 4.5px)' : 'minmax(0, 1fr)')).join(' ');
  return columns.map((c) => `minmax(0, ${c}fr)`).join(' ');
}
