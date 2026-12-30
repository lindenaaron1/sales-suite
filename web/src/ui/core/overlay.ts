import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';

/** Open layers, the newest last: Escape closes only the top one (a menu inside a window closes before the window). */
const stack: symbol[] = [];

/** Calls `close` on Escape, and on a press outside of `inside` when that is given. */
export function useDismiss(open: boolean, close: () => void, inside?: ReadonlyArray<RefObject<Element | null>>): void {
  const latest = useRef({ close, inside });
  latest.current = { close, inside };
  useEffect(() => {
    if (!open) return;
    const me = Symbol('layer');
    stack.push(me);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || stack.at(-1) !== me) return;
      e.preventDefault();
      e.stopPropagation();
      latest.current.close();
    };
    const onPress = (e: PointerEvent) => {
      const areas = latest.current.inside;
      if (!areas || stack.at(-1) !== me) return;
      const path = e.composedPath();
      if (!areas.some((r) => r.current && path.includes(r.current))) latest.current.close();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPress, true);
    return () => {
      stack.splice(stack.indexOf(me), 1);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPress, true);
    };
  }, [open]);
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

export function focusables(root: Element | null): HTMLElement[] {
  if (!root) return [];
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0);
}

/** Of a group of radio buttons the Tab key reaches only the chosen one. */
const passedOver = (el: HTMLElement, all: readonly HTMLElement[]): boolean =>
  el instanceof HTMLInputElement && el.type === 'radio' && !el.checked && all.some((o) => o instanceof HTMLInputElement && o.type === 'radio' && o.name === el.name && o.checked);

/** The (i) after a label opens its bubble on focus. */
const isHelp = (el: Element): boolean => el.closest('.sf-help') !== null;

/** Puts the cursor in the first control of a field that is opened to be changed. */
export function focusControl(box: Element | null): void {
  [...(box?.querySelectorAll<HTMLElement>('input, select, textarea, button, [contenteditable="true"]') ?? [])].find((el) => !isHelp(el))?.focus();
}

/** Where a person starts in a window: its first field, and not the (i) after a label. */
const startOf = (el: Element): HTMLElement | undefined =>
  el.querySelector<HTMLElement>('[data-autofocus]') ?? focusables(el.querySelector('.slds-modal__content')).find((f, _i, all) => !isHelp(f) && !passedOver(f, all));

/** Puts focus in the first field, also when the window draws it only after something has loaded. */
function focusStart(el: HTMLElement): () => void {
  const now = startOf(el);
  const standIn = now ?? focusables(el).find((f) => !isHelp(f)) ?? el;
  standIn.focus();
  if (now) return () => undefined;
  const watch = new MutationObserver(() => {
    // The person went somewhere already, or the field took the focus by itself.
    if (document.activeElement !== standIn && document.activeElement !== document.body) { watch.disconnect(); return; }
    const field = startOf(el);
    if (field) { watch.disconnect(); field.focus(); }
  });
  watch.observe(el, { childList: true, subtree: true });
  return () => watch.disconnect();
}

/** Keeps Tab inside `root` while it is open, puts focus in at the start and gives it back at the end. */
export function useFocusTrap(root: RefObject<HTMLElement | null>, active: boolean, first?: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (!active) return;
    const before = document.activeElement as HTMLElement | null;
    const el = root.current;
    let stop = (): void => undefined;
    if (el && !el.contains(document.activeElement)) {
      if (first?.current) first.current.focus();
      else stop = focusStart(el);
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !root.current) return;
      // A menu or a calendar opened from inside lives in the layer above; it looks after its own focus.
      if (document.activeElement && !root.current.contains(document.activeElement)) return;
      const all = focusables(root.current);
      const start = all.at(0);
      const end = all.at(-1);
      if (!start || !end) { e.preventDefault(); return; }
      if (e.shiftKey && (document.activeElement === start || document.activeElement === root.current)) { e.preventDefault(); end.focus(); }
      else if (!e.shiftKey && document.activeElement === end) { e.preventDefault(); start.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      stop();
      if (before?.isConnected) before.focus();
    };
  }, [active, root, first]);
}

export type Side = 'top' | 'bottom' | 'left' | 'right';
export type Align = 'start' | 'center' | 'end';
export interface Box { readonly left: number; readonly top: number; readonly width: number; readonly height: number }
export interface Placement { readonly side: Side; readonly align: Align; readonly left: number; readonly top: number }

const opposite: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/** Where a floating box goes beside its anchor: the wanted side if it fits, otherwise the other one, never off screen. */
export function place(anchor: Box, size: { width: number; height: number }, view: { width: number; height: number }, side: Side, align: Align, gap = 2): Placement {
  const room: Record<Side, number> = {
    top: anchor.top, bottom: view.height - anchor.top - anchor.height, left: anchor.left, right: view.width - anchor.left - anchor.width,
  };
  const need = side === 'top' || side === 'bottom' ? size.height + gap : size.width + gap;
  const used = room[side] < need && room[opposite[side]] > room[side] ? opposite[side] : side;
  const along = (start: number, length: number, own: number): number => (align === 'start' ? start : align === 'end' ? start + length - own : start + (length - own) / 2);
  const keep = (v: number, own: number, total: number): number => Math.max(4, Math.min(v, total - own - 4));
  if (used === 'top' || used === 'bottom') {
    return { side: used, align, left: keep(along(anchor.left, anchor.width, size.width), size.width, view.width), top: used === 'top' ? anchor.top - size.height - gap : anchor.top + anchor.height + gap };
  }
  return { side: used, align, left: used === 'left' ? anchor.left - size.width - gap : anchor.left + anchor.width + gap, top: keep(along(anchor.top, anchor.height, size.height), size.height, view.height) };
}

export interface FloatOptions { readonly side?: Side; readonly align?: Align; readonly gap?: number; readonly sameWidth?: boolean }

/** Keeps a floating box beside its anchor while the page scrolls or changes size. */
export function useFloat(open: boolean, anchor: RefObject<Element | null>, { side = 'bottom', align = 'start', gap = 2, sameWidth = false }: FloatOptions = {}) {
  const float = useRef<HTMLDivElement | null>(null);
  const [at, setAt] = useState<(Placement & { anchorWidth: number; toward: number }) | null>(null);
  const measure = useCallback(() => {
    if (!anchor.current || !float.current) return;
    const a = anchor.current.getBoundingClientRect();
    const f = float.current;
    const next = place(a, { width: f.offsetWidth, height: f.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }, side, align, gap);
    const toward = next.side === 'top' || next.side === 'bottom' ? a.left + a.width / 2 - next.left : a.top + a.height / 2 - next.top;
    setAt((old) => (old && old.left === next.left && old.top === next.top && old.side === next.side && old.anchorWidth === a.width && old.toward === toward ? old : { ...next, anchorWidth: a.width, toward }));
  }, [anchor, side, align, gap]);
  useLayoutEffect(() => {
    if (!open) { setAt(null); return; }
    measure();
    const watch = new ResizeObserver(measure);
    if (float.current) watch.observe(float.current);
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    return () => { watch.disconnect(); window.removeEventListener('scroll', measure, true); window.removeEventListener('resize', measure); };
  }, [open, measure]);
  const style: CSSProperties = {
    position: 'fixed', margin: 0, transform: 'none', right: 'auto', bottom: 'auto', left: at?.left ?? 0, top: at?.top ?? 0,
    // Laid out but not shown until its place is known; focus still works because it is not display:none.
    opacity: at ? 1 : 0, ...(sameWidth && at ? { width: at.anchorWidth, minWidth: at.anchorWidth, maxWidth: 'none' } : {}),
  };
  /** `toward`: how far along its edge the box faces the middle of the anchor. */
  return { ref: float, style, side: at?.side ?? side, toward: at?.toward ?? 0 };
}
