// Dragging with the mouse, a pen or the keyboard. Space on a handle picks a thing up, the arrow keys move it from
// place to place, Space drops it, Escape puts it back; a screen reader is told each step.
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type HTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefCallback } from 'react';
import { Portal } from './area';
import { cx } from './cx';

export interface DragSource<D = unknown> { readonly id: string; readonly data: D; readonly label: string }
export interface DropPlace { readonly dropId: string; readonly index: number }
type Axis = 'y' | 'x' | 'none';
interface Target {
  readonly id: string;
  readonly label: string;
  readonly axis: Axis;
  el: HTMLElement | null;
  accepts: (data: unknown) => boolean;
  onDrop: (source: DragSource, index: number) => void;
}
interface Active extends DragSource { readonly x: number; readonly y: number; readonly width: number; readonly keyboard: boolean }
interface Dnd {
  readonly active: Active | null;
  readonly over: DropPlace | null;
  readonly register: (t: Target) => () => void;
  readonly start: (source: DragSource, e: ReactPointerEvent, box: HTMLElement) => void;
  readonly key: (source: DragSource, e: ReactKeyboardEvent, box: HTMLElement) => void;
}

const Context = createContext<Dnd | null>(null);
const useDnd = (): Dnd => {
  const c = useContext(Context);
  if (!c) throw new Error('Dragging needs a <DragArea> around it');
  return c;
};

export interface Rect { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

/** Where between the rows a pointer is: before the first row whose middle is past it. */
export function dropIndex(rows: readonly Rect[], x: number, y: number, axis: Axis): number {
  if (axis === 'none') return rows.length;
  const i = rows.findIndex((r) => (axis === 'y' ? y < r.top + r.height / 2 : x < r.left + r.width / 2));
  return i < 0 ? rows.length : i;
}

/** The innermost of the areas that hold the point. */
export function innermost<T extends { readonly rect: Rect }>(areas: readonly T[], x: number, y: number): T | null {
  const hit = areas.filter(({ rect: r }) => x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height);
  return hit.reduce<T | null>((best, a) => (best === null || a.rect.width * a.rect.height <= best.rect.width * best.rect.height ? a : best), null);
}

/** Puts the row at `from` before the row that is at `to` now. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  if (from < 0 || from >= list.length) return out;
  const [item] = out.splice(from, 1);
  out.splice(to > from ? to - 1 : to, 0, item as T);
  return out;
}

const rowsOf = (el: HTMLElement): HTMLElement[] => [...el.querySelectorAll<HTMLElement>('[data-dnd-item]')].filter((r) => r.closest('[data-dnd-drop]') === el);

function scrollNear(el: HTMLElement | null, x: number, y: number): void {
  for (let p = el; p; p = p.parentElement) {
    const style = getComputedStyle(p);
    const r = p.getBoundingClientRect();
    if (/auto|scroll/.test(style.overflowY) && p.scrollHeight > p.clientHeight) p.scrollTop += y < r.top + 32 ? -12 : y > r.bottom - 32 ? 12 : 0;
    if (/auto|scroll/.test(style.overflowX) && p.scrollWidth > p.clientWidth) p.scrollLeft += x < r.left + 32 ? -12 : x > r.right - 32 ? 12 : 0;
  }
}

/** Everything that can be dragged and dropped onto one another sits inside one DragArea. */
export function DragArea({ children, preview, onDragChange }: { readonly children: ReactNode; readonly preview?: (source: DragSource) => ReactNode; readonly onDragChange?: (source: DragSource | null) => void }) {
  const targets = useRef(new Map<string, Target>());
  const [active, setActive] = useState<Active | null>(null);
  const [over, setOver] = useState<DropPlace | null>(null);
  const [said, setSaid] = useState('');
  const now = useRef<{ active: Active | null; over: DropPlace | null }>({ active: null, over: null });
  now.current = { active, over };
  const change = useRef(onDragChange);
  change.current = onDragChange;
  const dragging = active?.id ?? null;
  useEffect(() => { change.current?.(now.current.active); }, [dragging]);

  const register = useCallback((t: Target) => { targets.current.set(t.id, t); return () => { if (targets.current.get(t.id) === t) targets.current.delete(t.id); }; }, []);
  const placeAt = useCallback((source: DragSource, x: number, y: number): DropPlace | null => {
    const areas = [...targets.current.values()].filter((t) => t.el && t.accepts(source.data)).map((t) => ({ t, rect: t.el!.getBoundingClientRect() }));
    const best = innermost(areas, x, y);
    return best ? { dropId: best.t.id, index: dropIndex(rowsOf(best.t.el!).map((r) => r.getBoundingClientRect()), x, y, best.t.axis) } : null;
  }, []);
  const finish = useCallback((source: DragSource, place: DropPlace | null) => {
    setActive(null);
    setOver(null);
    const t = place ? targets.current.get(place.dropId) : undefined;
    setSaid(t && place ? `${source.label} dropped in ${t.label}, position ${place.index + 1}.` : `${source.label} was put back.`);
    if (t && place) t.onDrop(source, place.index);
  }, []);

  const start = useCallback((source: DragSource, e: ReactPointerEvent, box: HTMLElement) => {
    if (e.button !== 0) return;
    const from = { x: e.clientX, y: e.clientY };
    const width = box.getBoundingClientRect().width;
    let on = false;
    let place: DropPlace | null = null;
    const move = (m: PointerEvent): void => {
      // A few pixels first, so a click on the handle stays a click.
      if (!on && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 5) return;
      on = true;
      m.preventDefault();
      document.getSelection()?.removeAllRanges();
      scrollNear(document.elementFromPoint(m.clientX, m.clientY) as HTMLElement | null, m.clientX, m.clientY);
      place = placeAt(source, m.clientX, m.clientY);
      setActive({ ...source, x: m.clientX, y: m.clientY, width, keyboard: false });
      setOver((old) => (old?.dropId === place?.dropId && old?.index === place?.index ? old : place));
    };
    const stop = (): void => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', cancel);
      document.removeEventListener('keydown', esc, true);
    };
    const up = (): void => {
      stop();
      if (!on) return;
      // The click that follows a drop must not open the card.
      const swallow = (c: MouseEvent): void => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      finish(source, place);
    };
    const cancel = (): void => { stop(); if (on) finish(source, null); };
    const esc = (k: KeyboardEvent): void => { if (k.key === 'Escape') { k.stopPropagation(); cancel(); } };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', cancel);
    document.addEventListener('keydown', esc, true);
  }, [placeAt, finish]);

  const key = useCallback((source: DragSource, e: ReactKeyboardEvent, box: HTMLElement) => {
    const { active: held, over: at } = now.current;
    if (!held) {
      if (e.key !== ' ') return;
      e.preventDefault();
      const r = box.getBoundingClientRect();
      const place = placeAt(source, r.left + r.width / 2, r.top + r.height / 2 - 1);
      setActive({ ...source, x: r.left, y: r.top, width: r.width, keyboard: true });
      setOver(place);
      setSaid(`${source.label} picked up. Use the arrow keys to move it, Space to drop it, Escape to put it back.`);
      return;
    }
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); finish(held, null); return; }
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); finish(held, at); return; }
    const usable = [...targets.current.values()].filter((t) => t.el && t.accepts(source.data)).sort((a, b) => (a.el!.compareDocumentPosition(b.el!) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    if (!usable.length || !e.key.startsWith('Arrow')) return;
    e.preventDefault();
    const ti = usable.findIndex((t) => t.id === at?.dropId);
    const forward = e.key === 'ArrowDown' || e.key === 'ArrowRight';
    const target = usable[ti];
    const along = target?.axis === 'y' ? /Up|Down/.test(e.key) : target?.axis === 'x' ? /Left|Right/.test(e.key) : false;
    const count = target ? rowsOf(target.el!).length : 0;
    const step = (at?.index ?? 0) + (forward ? 1 : -1);
    let place: DropPlace;
    if (target && at && along && step >= 0 && step <= count) place = { dropId: target.id, index: step };
    else {
      const next = usable[(ti + (forward ? 1 : -1) + usable.length) % usable.length]!;
      place = { dropId: next.id, index: forward || next.axis === 'none' ? 0 : rowsOf(next.el!).length };
    }
    setOver(place);
    const t = targets.current.get(place.dropId);
    t?.el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    setSaid(`${source.label}: ${t?.label ?? ''}, position ${place.index + 1}.`);
  }, [placeAt, finish]);

  const value = useMemo(() => ({ active, over, register, start, key }), [active, over, register, start, key]);
  return (
    <Context.Provider value={value}>
      {children}
      <div className="slds-assistive-text" aria-live="assertive">{said}</div>
      {active && !active.keyboard ? <Portal><div className="sf-drag-preview" style={{ left: active.x + 8, top: active.y + 8, maxWidth: active.width }}>{preview?.(active) ?? active.label}</div></Portal> : null}
    </Context.Provider>
  );
}

export interface Draggable {
  readonly dragging: boolean;
  /** Put these on the thing that moves. */
  readonly itemProps: HTMLAttributes<HTMLElement> & { readonly ref: RefCallback<HTMLElement>; readonly 'data-dnd-item': string };
  /** Put these on the part the person grabs; it may be the thing itself. */
  readonly handleProps: HTMLAttributes<HTMLElement>;
}

export function useDraggable<D>(source: DragSource<D>, disabled = false): Draggable {
  const dnd = useDnd();
  const box = useRef<HTMLElement | null>(null);
  const ref = useCallback((el: HTMLElement | null) => { box.current = el; }, []);
  return {
    dragging: dnd.active?.id === source.id,
    itemProps: { ref, 'data-dnd-item': source.id },
    handleProps: disabled ? {} : {
      tabIndex: 0, role: 'button', 'aria-roledescription': 'draggable', 'aria-label': `Move ${source.label}`,
      onPointerDown: (e) => {
        if ((e.target as Element).closest('button, input, select, textarea, [contenteditable="true"]') !== null && e.target !== e.currentTarget && !(e.target as Element).closest('[data-dnd-handle]')) return;
        dnd.start(source, e, box.current ?? e.currentTarget);
      },
      onKeyDown: (e) => { if (e.target === e.currentTarget) dnd.key(source, e, box.current ?? e.currentTarget); },
    },
  };
}

export interface DropOptions {
  readonly id: string;
  /** Read out: "Contacted column". */
  readonly label: string;
  /** y: rows under each other. x: side by side. none: the place inside does not matter. */
  readonly axis?: Axis;
  readonly accepts?: (data: unknown) => boolean;
  readonly onDrop: (source: DragSource, index: number) => void;
}
export interface Droppable {
  readonly isOver: boolean;
  /** Where it would land; null while nothing hovers here. Draw a DropLine there. */
  readonly index: number | null;
  /** Something that fits is being dragged. */
  readonly ready: boolean;
  readonly dropProps: { readonly ref: RefCallback<HTMLElement>; readonly 'data-dnd-drop': string };
}

export function useDroppable({ id, label, axis = 'y', accepts, onDrop }: DropOptions): Droppable {
  const { active, over, register } = useDnd();
  const target = useRef<Target | null>(null);
  const el = useRef<HTMLElement | null>(null);
  if (target.current) { target.current.accepts = accepts ?? (() => true); target.current.onDrop = onDrop; }
  useEffect(() => {
    const t: Target = { id, label, axis, el: el.current, accepts: accepts ?? (() => true), onDrop };
    target.current = t;
    return register(t);
    // accepts and onDrop are refreshed above on every draw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, label, axis, register]);
  const ref = useCallback((node: HTMLElement | null) => { el.current = node; if (target.current) target.current.el = node; }, []);
  const isOver = over?.dropId === id;
  return { isOver, index: isOver ? over.index : null, ready: active !== null && (accepts?.(active.data) ?? true), dropProps: { ref, 'data-dnd-drop': id } };
}

/** The blue line where the thing will land. */
export const DropLine = ({ axis = 'y' }: { readonly axis?: 'y' | 'x' }) => <div className={cx('sf-drop-line', axis === 'x' && 'sf-drop-line_x')} aria-hidden="true" />;

export interface SortableListProps<T> {
  readonly items: readonly T[];
  readonly itemId: (item: T) => string;
  readonly itemLabel: (item: T) => string;
  readonly onReorder: (items: T[]) => void;
  readonly render: (item: T, drag: Draggable, index: number) => ReactNode;
  readonly label: string;
  readonly className?: string;
}

/** A list whose rows change places by dragging, alone or inside a DragArea. */
export function SortableList<T>(props: SortableListProps<T>) {
  return useContext(Context) ? <Rows {...props} /> : <DragArea><Rows {...props} /></DragArea>;
}

function Rows<T>({ items, itemId, itemLabel, onReorder, render, label, className }: SortableListProps<T>) {
  const id = useId();
  const drop = useDroppable({
    id, label, accepts: (d) => (d as { list?: string }).list === id,
    onDrop: (s, to) => { const from = items.findIndex((i) => itemId(i) === s.id); const next = moveItem(items, from, to); if (from >= 0 && next.some((x, n) => x !== items[n])) onReorder(next); },
  });
  return (
    <ul className={className} aria-label={label} {...drop.dropProps}>
      {items.map((item, i) => <SortableRow key={itemId(item)} line={drop.index === i} source={{ id: itemId(item), label: itemLabel(item), data: { list: id } }} render={(d) => render(item, d, i)} />)}
      {drop.index === items.length ? <li role="presentation"><DropLine /></li> : null}
    </ul>
  );
}

function SortableRow({ source, line, render }: { readonly source: DragSource; readonly line: boolean; readonly render: (d: Draggable) => ReactNode }) {
  const drag = useDraggable(source);
  return <>{line ? <li role="presentation"><DropLine /></li> : null}{render(drag)}</>;
}
