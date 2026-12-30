import type { JsonObject } from '../../engine';
import { elementsOf, nameOf, START } from './body';
import { setTarget, slotOf, slotsOf, startSlots, type Slot } from './slots';

/** The automation as boxes and ways, read once for a drawing or an edit. */
export class Graph {
  readonly slots = new Map<string, readonly Slot[]>();
  readonly kinds = new Map<string, string>();

  constructor(body: JsonObject) {
    this.slots.set(START, startSlots(body));
    for (const { kind, node } of elementsOf(body)) {
      this.slots.set(nameOf(node), slotsOf(kind, node));
      this.kinds.set(nameOf(node), kind);
    }
    this.#keepReachable();
  }

  /** A "Go To" to an element that no other way leads to is an ordinary way, or the element would be drawn nowhere. */
  #keepReachable(): void {
    for (;;) {
      const reached = new Set(this.reach([START], new Set(), true));
      const lost = (s: Slot): boolean => s.goTo === true && this.has(s.target) && !reached.has(s.target);
      const owner = [...reached, ...this.slots.keys()].find((name) => this.slots.get(name)!.some(lost));
      if (owner === undefined) return;
      const slots = this.slots.get(owner)!;
      const first = slots.findIndex(lost);
      this.slots.set(owner, slots.map((s, i) => (i === first ? { ...s, goTo: false } : s)));
    }
  }

  has = (name: string | null): name is string => name !== null && this.slots.has(name);

  /** The elements one step further. A "Go To" is no step, and a fault path only when it is asked for. */
  next(name: string, faults = false): readonly string[] {
    return (this.slots.get(name) ?? []).filter((s) => !s.goTo && (faults || s.role !== 'fault')).map((s) => s.target).filter(this.has);
  }

  /** Everything that can come after these places, themselves included, in the order it is reached. Doesn't go past `stops`. */
  reach(from: readonly (string | null)[], stops: ReadonlySet<string> = new Set(), faults = false): readonly string[] {
    const found = new Set<string>();
    const open = from.filter(this.has);
    while (open.length > 0) {
      const name = open.shift()!;
      if (found.has(name)) continue;
      found.add(name);
      if (!stops.has(name)) open.push(...this.next(name, faults));
    }
    return [...found];
  }

  /**
   * Where the ways of an element come together again. When some of them end before that, it is the place where most of
   * the others do; null when no two of them meet.
   */
  meeting(ways: readonly (string | null)[], stops: ReadonlySet<string> = new Set(), usable: (name: string) => boolean = () => true): string | null {
    const live = ways.filter(this.has);
    if (live.length < 2) return null;
    const reached = live.map((w) => this.reach([w], stops).filter(usable));
    const count = new Map<string, number>();
    const depth = new Map<string, number>();
    for (const list of reached) {
      list.forEach((name, i) => {
        count.set(name, (count.get(name) ?? 0) + 1);
        depth.set(name, Math.max(depth.get(name) ?? 0, i));
      });
    }
    const most = Math.max(0, ...count.values());
    if (most < 2) return null;
    const best = [...count].filter(([, n]) => n === most).map(([name]) => name);
    // Of several, the one that leads to all the others: nothing they share comes before it.
    const first = best.find((name) => { const after = new Set(this.reach([name], stops)); return best.every((b) => after.has(b)); });
    return first ?? best.sort((a, b) => depth.get(a)! - depth.get(b)!)[0]!;
  }
}

/** The body as it is drawn: a "Go To" that is an ordinary way (`#keepReachable`) loses its mark. An edit starts and ends with this, or the mark would go along to a way where it is wrong. */
export function settled(body: JsonObject): JsonObject {
  let next = body;
  for (const [owner, slots] of new Graph(body).slots) {
    for (const s of slots) if (s.goTo === false && slotOf(body, { owner, slot: s.id })?.goTo) next = setTarget(next, { owner, slot: s.id }, s.target);
  }
  return next;
}
