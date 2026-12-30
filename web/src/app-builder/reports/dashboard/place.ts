import { fit, LEAST, type Place, type Widget } from '../model/dashboard';

/** One under the other over the whole width, in reading order: a dashboard in a narrow place. */
export function stacked(widgets: readonly Widget[], columns: number): Widget[] {
  let row = 0;
  return [...widgets].sort((a, b) => a.place.row - b.place.row || a.place.column - b.place.column).map((w) => {
    const place = { column: 0, row, width: columns, height: w.place.height };
    row += w.place.height;
    return { ...w, place };
  });
}

export type Edge = 'move' | 'n' | 'e' | 's' | 'w' | 'se';

/** Where a widget stands after its edge, or the whole of it, moved by this many columns and rows. */
export function pulled(place: Place, edge: Edge, columns: number, rows: number, most: number): Place {
  if (edge === 'move') return fit({ ...place, column: place.column + columns, row: place.row + rows }, most);
  let { column, row, width, height } = place;
  if (edge === 'e' || edge === 'se') width = Math.min(most - column, Math.max(LEAST.width, width + columns));
  if (edge === 's' || edge === 'se') height = Math.max(LEAST.height, height + rows);
  if (edge === 'w') { const to = Math.max(0, Math.min(column + width - LEAST.width, column + columns)); width += column - to; column = to; }
  if (edge === 'n') { const to = Math.max(0, Math.min(row + height - LEAST.height, row + rows)); height += row - to; row = to; }
  return { column, row, width, height };
}
