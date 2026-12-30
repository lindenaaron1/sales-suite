import type { Column } from './types';

const SAMPLE_ROWS = 50;
const CHARACTER = 7;
/** The pencil of a cell that can be changed, and the arrow of the sorted column. */
const PENCIL = 24;
const ARROW = 16;

/**
 * How wide each column would like to be, from its first rows and its title: a column of long names gets
 * more of the table than one of small numbers.
 */
export function likedWidths<R>(columns: ReadonlyArray<Column<R>>, rows: readonly R[]): readonly number[] {
  const sample = rows.slice(0, SAMPLE_ROWS);
  return columns.map(({ label, text, editor, sortable, minWidth = 60 }) => {
    const lengths = text ? sample.map((r) => text(r).length).sort((a, b) => a - b) : [];
    // One very long value must not take the room of the others.
    const usual = lengths[Math.floor(lengths.length * 0.9)] ?? 0;
    return Math.min(280, Math.max(minWidth, usual * CHARACTER + 24 + (editor ? PENCIL : 0), label.length * CHARACTER + 44 + (sortable ? ARROW : 0)));
  });
}

// Only the rows near the screen are drawn. Rows that wrap have their own heights; the others share one.

/** The top of every row, and the total at the end (one more entry than there are rows). */
export function rowTops(count: number, rowHeight: number, heightOf?: (i: number) => number | undefined): Float64Array {
  const tops = new Float64Array(count + 1);
  for (let i = 0; i < count; i += 1) tops[i + 1] = tops[i]! + (heightOf?.(i) ?? rowHeight);
  return tops;
}

/** The first row to draw and the one after the last, with a few extra on both sides. */
export function visibleRange(tops: Float64Array, scrollTop: number, height: number, extra = 8): { readonly start: number; readonly end: number } {
  const count = tops.length - 1;
  const rowAt = (y: number): number => {
    let low = 0;
    let high = count;
    while (low < high) { const mid = (low + high) >> 1; if (tops[mid + 1]! <= y) low = mid + 1; else high = mid; }
    return low;
  };
  return { start: Math.max(0, rowAt(scrollTop) - extra), end: Math.min(count, rowAt(scrollTop + height) + 1 + extra) };
}

/** Rows between the last ticked one and this one get the same tick (Shift-click). */
export function selectRange(ids: readonly string[], selected: ReadonlySet<string>, from: string | null, to: string, on: boolean): string[] {
  const a = from === null ? -1 : ids.indexOf(from);
  const b = ids.indexOf(to);
  const [low, high] = a < 0 ? [b, b] : a < b ? [a, b] : [b, a];
  const next = new Set(selected);
  for (let i = low; i <= high; i += 1) if (on) next.add(ids[i]!); else next.delete(ids[i]!);
  return [...next];
}
