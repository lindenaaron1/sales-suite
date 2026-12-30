import { useRef, useState, type KeyboardEvent, type RefObject } from 'react';

type Cell = readonly [row: number, column: number];
const STEPS: Readonly<Record<string, Cell>> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

export interface Roving {
  readonly box: RefObject<HTMLDivElement | null>;
  readonly cell: (row: number, column: number) => { readonly 'data-at': string; readonly tabIndex: 0 | -1 };
  readonly onKeyDown: (e: KeyboardEvent) => void;
}

/** Many buttons in rows and columns that are one stop for the Tab key; the arrow keys go from one to the next. */
export function useRoving(rows: number, columns: number, start: Cell): Roving {
  const box = useRef<HTMLDivElement | null>(null);
  const [at, setAt] = useState<Cell>(start);
  const stop: Cell = [Math.min(at[0], rows - 1), Math.min(at[1], columns - 1)];
  return {
    box,
    cell: (row, column) => ({ 'data-at': `${row}:${column}`, tabIndex: row === stop[0] && column === stop[1] ? 0 : -1 }),
    onKeyDown: (e) => {
      const step = STEPS[e.key];
      const here = /^(\d+):(\d+)$/.exec((e.target as HTMLElement).dataset['at'] ?? '');
      if (!step || !here) return;
      e.preventDefault();
      const next: Cell = [Number(here[1]) + step[0], Number(here[2]) + step[1]];
      const button = box.current?.querySelector<HTMLElement>(`[data-at="${next[0]}:${next[1]}"]`);
      if (!button) return;
      setAt(next);
      button.focus();
    },
  };
}
