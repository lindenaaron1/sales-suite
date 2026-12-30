import { useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { stretchOf, type Piece } from './dates';

const QUARTER = 15;
const DAY = 24 * 60;

export interface Drag { readonly key: string; readonly kind: 'move' | 'stretch'; readonly days: number; readonly minutes: number; readonly width: number }
export interface BlockDrag {
  readonly drag: Drag | null;
  readonly start: (e: ReactPointerEvent, key: string, kind: Drag['kind'], piece: Piece, column: number) => void;
}

/**
 * Moves a block over the grid, or stretches its end, in steps of a quarter of an hour. A few pixels first, so that a click
 * stays a click. With a finger the grid scrolls instead.
 */
export function useBlockDrag(box: RefObject<HTMLElement | null>, columns: number, hourHeight: number, onDrop: (piece: Piece, drag: Drag) => void): BlockDrag {
  const [drag, setDrag] = useState<Drag | null>(null);
  const drop = useRef(onDrop);
  drop.current = onDrop;
  const start: BlockDrag['start'] = (e, key, kind, piece, column) => {
    const grid = box.current;
    const width = (e.currentTarget as HTMLElement).closest('.dl-cal-column')?.getBoundingClientRect().width ?? 0;
    if (e.button !== 0 || e.pointerType === 'touch' || !grid || !width) return;
    e.stopPropagation();
    const from = { x: e.clientX, y: e.clientY, scrolled: grid.scrollTop };
    let now: Drag | null = null;
    const within = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high);
    const move = (m: PointerEvent): void => {
      if (!now && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 5) return;
      m.preventDefault();
      document.getSelection()?.removeAllRanges();
      const { top, bottom } = grid.getBoundingClientRect();
      if (m.clientY > bottom - 24) grid.scrollTop += 12;
      else if (m.clientY < top + 72) grid.scrollTop -= 12;
      const steps = Math.round((((m.clientY - from.y + grid.scrollTop - from.scrolled) / hourHeight) * 60) / QUARTER) * QUARTER;
      now = {
        key, kind, width, days: kind === 'move' ? within(Math.round((m.clientX - from.x) / width), -column, columns - 1 - column) : 0,
        minutes: kind === 'move' ? within(steps, -piece.top, DAY - QUARTER - piece.top) : within(steps, ...stretchOf(piece)),
      };
      setDrag(now);
    };
    const stop = (): void => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', stop);
      document.removeEventListener('keydown', escape, true);
      setDrag(null);
    };
    const up = (): void => {
      stop();
      if (!now) return;
      // The click that follows must not open the card.
      const swallow = (c: MouseEvent): void => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      if (now.days || now.minutes) drop.current(piece, now);
    };
    const escape = (k: KeyboardEvent): void => { if (k.key === 'Escape') { k.stopPropagation(); stop(); } };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', stop);
    document.addEventListener('keydown', escape, true);
  };
  return { drag, start };
}
