// Turns the answer of a report into the lines of its table. No drawing here, so that the rules can be tested.
import type { ReportGroup, ReportResult } from '../../../../../packages/platform/src/api';
import type { ReportColumnInfo, ReportShow } from '../../../../../packages/platform/src/reports/result';

export interface Cell { readonly label: string; readonly html?: string }
/** A summary under a column: "Avg" and its number. */
export interface SummaryCell { readonly word: string; readonly text: string }
export interface GroupCell { readonly group: ReportGroup; readonly level: number; readonly count: number | null; readonly span: number; readonly path: readonly ReportGroup[] }

export type Line =
  | { readonly kind: 'detail'; readonly groups: readonly (GroupCell | null)[]; readonly recordId: string | null; readonly cells: readonly Cell[] }
  | { readonly kind: 'group'; readonly groups: readonly (GroupCell | null)[]; readonly numbers: readonly string[] }
  | { readonly kind: 'subtotal' | 'total'; readonly level: number; readonly key: string; readonly groups: readonly (GroupCell | null)[]; readonly count: number | null; readonly cells: readonly (readonly SummaryCell[])[]; readonly formulas: readonly string[] };

const SHOW: ReportShow = { details: true, subtotals: true, grandTotal: true, rowCounts: true };
export const showOf = (result: ReportResult): ReportShow => result.show ?? SHOW;

const WORDS: Readonly<Record<string, string>> = { Sum: 'Sum', Average: 'Avg', Maximum: 'Max', Minimum: 'Min', Median: 'Median', Unique: 'Unique' };
interface Placed { readonly info: ReportColumnInfo; readonly at: number; readonly column: number | null; readonly word: string }

/** Which column each summary belongs under; a summary formula has none and gets a column of its own. */
export function placeSummaries(result: ReportResult): { readonly placed: readonly Placed[]; readonly formulas: readonly Placed[]; readonly count: number } {
  const summaries = result.summaries ?? [];
  const all = summaries.map((info, at): Placed => {
    const [, field, aggregate] = /^(.*):(\w+)$/.exec(info.name) ?? [];
    const column = field === undefined ? -1 : result.columns.findIndex((c) => c.name.toLowerCase() === field.toLowerCase());
    return { info, at, column: column < 0 ? null : column, word: WORDS[aggregate ?? ''] ?? info.label };
  });
  return { placed: all.filter((p) => p.column !== null), formulas: all.filter((p) => p.column === null && p.info.name !== 'RowCount'), count: summaries.findIndex((s) => s.name === 'RowCount') };
}

/** The columns beside the groups while the detail rows are hidden: every summary, the record count first. The count also shows when there is nothing else. */
export function numberColumns(result: ReportResult): readonly ReportColumnInfo[] {
  const { count } = placeSummaries(result);
  const all = result.summaries ?? [];
  const others = all.filter((_, i) => i !== count);
  return [...(count >= 0 && (showOf(result).rowCounts || others.length === 0) ? [all[count]!] : []), ...others];
}
export function numbersAt(result: ReportResult, key: string): readonly string[] {
  const totals = result.totals[key];
  return numberColumns(result).map((c) => totals?.[(result.summaries ?? []).indexOf(c)]?.label ?? '');
}

export const leavesOf = (groups: readonly ReportGroup[], path: readonly ReportGroup[] = []): readonly (readonly ReportGroup[])[] =>
  groups.flatMap((g) => (g.groups.length > 0 ? leavesOf(g.groups, [...path, g]) : [[...path, g]]));

const cellsOf = (result: ReportResult, row: ReportResult['rows'][number]): Cell[] =>
  row.cells.map((c, i) => ({ label: c.label, ...(result.columns[i]?.html && typeof c.value === 'string' && { html: c.value }) }));

type SummaryLine = Extract<Line, { readonly formulas: readonly string[] }>;
function summaryLine(result: ReportResult, key: string): Pick<SummaryLine, 'key' | 'count' | 'cells' | 'formulas'> {
  const totals = result.totals[key];
  const { placed, formulas, count } = placeSummaries(result);
  const text = (p: Placed): string => totals?.[p.at]?.label ?? '';
  return {
    key, count: showOf(result).rowCounts && count >= 0 ? totals?.[count]?.value ?? null : null,
    cells: result.columns.map((_, i) => placed.filter((p) => p.column === i).map((p) => ({ word: p.word, text: text(p) }))), formulas: formulas.map(text),
  };
}

/** Lines of a tabular or summary report. The first line of a group carries its cell, which spans the lines under it. */
export function linesOf(result: ReportResult): readonly Line[] {
  const show = showOf(result);
  const depth = result.groupings?.down.length ?? (result.groupsDown.length > 0 ? 1 : 0);
  const none = (): (GroupCell | null)[] => Array.from({ length: depth }, () => null);
  const total = (): Line[] => (show.grandTotal && (depth > 0 || (result.summaries ?? []).length > 1 || show.rowCounts) ? [{ kind: 'total', level: 0, groups: none(), ...summaryLine(result, 'T!T') }] : []);
  if (depth === 0) return [...result.rows.map((r): Line => ({ kind: 'detail', groups: [], recordId: r.recordId, cells: cellsOf(result, r) })), ...total()];

  const rows = new Map<string, ReportResult['rows'][number][]>();
  for (const row of result.rows) { const key = row.group.split('!')[0]!; const list = rows.get(key); if (list) list.push(row); else rows.set(key, [row]); }
  const walk = (group: ReportGroup, level: number, path: readonly ReportGroup[]): Line[] => {
    const own = [...path, group];
    const inside: Line[] = group.groups.length > 0 ? group.groups.flatMap((g) => walk(g, level + 1, own))
      : show.details ? (rows.get(group.key) ?? []).map((r): Line => ({ kind: 'detail', groups: none(), recordId: r.recordId, cells: cellsOf(result, r) }))
      : [{ kind: 'group', groups: none(), numbers: numbersAt(result, `${group.key}!T`) }];
    // A group whose rows are not among those shown still says how many there are.
    if (inside.length === 0) inside.push({ kind: 'detail', groups: none(), recordId: null, cells: result.columns.map(() => ({ label: '' })) });
    const isLeafWithoutDetails = !show.details && group.groups.length === 0;
    if (show.subtotals && !isLeafWithoutDetails) inside.push({ kind: 'subtotal', level: level + 1, groups: none(), ...summaryLine(result, `${group.key}!T`) });
    const { count } = placeSummaries(result);
    const cell: GroupCell = { group, level, path: own, span: inside.length, count: show.rowCounts && show.details && count >= 0 ? result.totals[`${group.key}!T`]?.[count]?.value ?? null : null };
    const first = inside[0]!;
    inside[0] = { ...first, groups: first.groups.map((g, i) => (i === level ? cell : g)) } as Line;
    return inside;
  };
  return [...result.groupsDown.flatMap((g) => walk(g, 0, [])), ...total()];
}

export interface MatrixLine { readonly groups: readonly (GroupCell | null)[]; readonly kind: 'row' | 'subtotal' | 'total'; readonly level: number; readonly key: string }
export interface AcrossHead { readonly label: string; readonly span: number; readonly group: ReportGroup | null; readonly isTotal: boolean }

/** A matrix: the column groups above each other, and one line for every row group. */
export function matrixOf(result: ReportResult): { readonly heads: readonly (readonly AcrossHead[])[]; readonly columns: readonly string[]; readonly lines: readonly MatrixLine[] } {
  const show = showOf(result);
  const depthDown = result.groupings?.down.length ?? 1;
  const depthAcross = result.groupings?.across.length ?? 1;
  const columns: string[] = [];
  const heads: AcrossHead[][] = Array.from({ length: depthAcross }, () => []);
  const across = (group: ReportGroup, level: number): number => {
    const at = heads[level]!.length;
    heads[level]!.push({ label: group.label, span: 1, group, isTotal: false });
    let span = 0;
    if (group.groups.length === 0) { columns.push(group.key); span = 1; } else {
      for (const g of group.groups) span += across(g, level + 1);
      if (show.subtotals) { columns.push(group.key); for (let l = level + 1; l < depthAcross; l += 1) heads[l]!.push({ label: l === level + 1 ? 'Subtotal' : '', span: 1, group: null, isTotal: true }); span += 1; }
    }
    heads[level]![at] = { label: group.label, span, group, isTotal: false };
    return span;
  };
  for (const g of result.groupsAcross) across(g, 0);
  if (show.grandTotal) { columns.push('T'); heads.forEach((row, i) => row.push({ label: i === 0 ? 'Total' : '', span: 1, group: null, isTotal: true })); }

  const none = (): (GroupCell | null)[] => Array.from({ length: depthDown }, () => null);
  const walk = (group: ReportGroup, level: number, path: readonly ReportGroup[]): MatrixLine[] => {
    const own = [...path, group];
    const inside: MatrixLine[] = group.groups.length > 0 ? group.groups.flatMap((g) => walk(g, level + 1, own)) : [{ groups: none(), kind: 'row', level, key: group.key }];
    if (group.groups.length > 0 && show.subtotals) inside.push({ groups: none(), kind: 'subtotal', level: level + 1, key: group.key });
    const cell: GroupCell = { group, level, path: own, span: inside.length, count: null };
    inside[0] = { ...inside[0]!, groups: inside[0]!.groups.map((g, i) => (i === level ? cell : g)) };
    return inside;
  };
  const lines = result.groupsDown.flatMap((g) => walk(g, 0, []));
  if (show.grandTotal) lines.push({ groups: none(), kind: 'total', level: 0, key: 'T' });
  return { heads, columns, lines };
}

export interface JoinedLine { readonly kind: 'detail' | 'group' | 'subtotal' | 'total'; readonly groups: readonly (GroupCell | null)[]; readonly blocks: readonly (Line | null)[] }
/** A joined report: the blocks stand side by side, and the groups of the whole give every block the same lines. */
export function joinedLines(result: ReportResult): readonly JoinedLine[] {
  const blocks = (result.blocks ?? []).map((b) => b.result);
  const depth = result.groupings?.down.length ?? (result.groupsDown.length > 0 ? 1 : 0);
  const none = (): (GroupCell | null)[] => Array.from({ length: depth }, () => null);
  const show = showOf(result);
  const totalOf = (key: string, kind: 'subtotal' | 'total', level: number): JoinedLine => ({ kind, groups: none(), blocks: blocks.map((b): Line | null => (b.totals[key] ? { kind, level, groups: [], ...summaryLine(b, key) } : null)) });
  const details = (key: string | null): JoinedLine[] => {
    const own = blocks.map((b) => b.rows.filter((r) => key === null || r.group.split('!')[0] === key));
    return Array.from({ length: Math.max(0, ...own.map((r) => r.length)) }, (_, i): JoinedLine => ({
      kind: 'detail', groups: none(), blocks: blocks.map((b, n): Line | null => { const r = own[n]![i]; return r ? { kind: 'detail', groups: [], recordId: r.recordId, cells: cellsOf(b, r) } : null; }),
    }));
  };
  if (depth === 0) return [...(show.details ? details(null) : []), ...(show.grandTotal ? [totalOf('T!T', 'total', 0)] : [])];
  const walk = (group: ReportGroup, level: number, path: readonly ReportGroup[]): JoinedLine[] => {
    const own = [...path, group];
    const inside = group.groups.length > 0 ? group.groups.flatMap((g) => walk(g, level + 1, own)) : show.details ? details(group.key) : [];
    if (show.subtotals || inside.length === 0) inside.push(totalOf(`${group.key}!T`, 'subtotal', level + 1));
    inside[0] = { ...inside[0]!, groups: inside[0]!.groups.map((g, i) => (i === level ? { group, level, path: own, span: inside.length, count: null } : g)) };
    return inside;
  };
  return [...result.groupsDown.flatMap((g) => walk(g, 0, [])), ...(show.grandTotal ? [totalOf('T!T', 'total', 0)] : [])];
}
