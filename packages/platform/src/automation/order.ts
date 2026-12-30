/** What decides when one of several automations of the same object and moment runs. */
export interface InOrder {
  readonly name: string;
  /** The Trigger Order, 1 to 2,000; null when it has none. */
  readonly order: number | null;
  readonly createdAt?: string | undefined;
}

export const LAST_ORDER = 2000;
/** Those without a number run between 1,000 and 1,001. */
const NO_NUMBER = 1000.5;
const place = ({ order }: InOrder): number => order ?? NO_NUMBER;

/** The order: 1 to 1,000; then those without a number by creation date; then 1,001 to 2,000. */
export const byOrder = (a: InOrder, b: InOrder): number =>
  place(a) - place(b) || (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.name.localeCompare(b.name);

/** `count` whole numbers between two places, in tens where there is room, so that one more fits in between later. */
function between(low: number, high: number, count: number): number[] | null {
  const [first, last] = [Math.floor(low) + 1, Math.ceil(high) - 1];
  const room = last - first + 1;
  if (room < count) return null;
  const ten = (Math.floor(low / 10) + 1) * 10;
  if (ten + (count - 1) * 10 <= last) return Array.from({ length: count }, (_, i) => ten + i * 10);
  return Array.from({ length: count }, (_, i) => first + Math.floor(((i + 0.5) * room) / count));
}

/**
 * The numbers that make automations run in the order of the list. As many as possible keep the number they have, and a
 * `fixed` one always does. Null when there is no such numbering, for example between two fixed ones without a number.
 */
export function numbersFor(wanted: readonly (InOrder & { readonly fixed: boolean })[]): ReadonlyMap<string, number | null> | null {
  const end = wanted.length;
  const at = (i: number): number => (i < 0 ? 0 : i === end ? LAST_ORDER + 1 : place(wanted[i]!));
  /** For each one that keeps its number: how many up to it do, and which one before it. */
  const best: ({ readonly kept: number; readonly from: number } | null)[] = [];
  for (let i = 0; i <= end; i++) {
    let found: { kept: number; from: number } | null = null;
    for (let j = i - 1; j >= -1; j--) {
      const before = j < 0 ? { kept: 0 } : best[j];
      const inOrder = j < 0 || i === end || byOrder(wanted[j]!, wanted[i]!) < 0;
      if (before && inOrder && between(at(j), at(i), i - j - 1) && (!found || before.kept + 1 > found.kept)) found = { kept: before.kept + 1, from: j };
      if (j >= 0 && wanted[j]!.fixed) break;
    }
    best.push(found);
  }
  if (!best[end]) return null;
  const numbers = new Map(wanted.map((w) => [w.name, w.order]));
  for (let i = end; i >= 0; i = best[i]!.from) {
    const { from } = best[i]!;
    between(at(from), at(i), i - from - 1)!.forEach((n, k) => numbers.set(wanted[from + 1 + k]!.name, n));
  }
  return numbers;
}
