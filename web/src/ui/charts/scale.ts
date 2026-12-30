/** Round numbers for an axis that holds every value and zero. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  const low = Math.min(0, min);
  const high = Math.max(0, max);
  if (low === high) return [0, 1];
  const raw = (high - low) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((s) => s * power >= raw * 0.999) ?? 10) * power;
  const ticks: number[] = [];
  for (let i = Math.floor(low / step + 1e-9); i <= Math.ceil(high / step - 1e-9); i += 1) ticks.push(Number((i * step).toPrecision(12)));
  return ticks;
}

export const linear = (d0: number, d1: number, r0: number, r1: number) => (v: number): number => (d1 === d0 ? r0 : r0 + ((v - d0) / (d1 - d0)) * (r1 - r0));

export interface Series { readonly name: string; readonly values: ReadonlyArray<number | null>; readonly color?: string }
export interface Segment { readonly from: number; readonly to: number }

/** Stacks the series of one category; values above and below zero go their own way. */
export function stackAt(series: readonly Series[], category: number): Segment[] {
  let up = 0;
  let down = 0;
  return series.map((s) => {
    const v = s.values[category] ?? 0;
    const from = v >= 0 ? up : down;
    if (v >= 0) up += v; else down += v;
    return { from, to: from + v };
  });
}

export function extent(series: readonly Series[], categories: number, stacked: boolean): [number, number] {
  let min = 0;
  let max = 0;
  for (let c = 0; c < categories; c += 1) {
    const ends = stacked ? stackAt(series, c).map((s) => s.to) : series.map((s) => s.values[c] ?? 0);
    min = Math.min(min, ...ends);
    max = Math.max(max, ...ends);
  }
  return [min, max];
}

const point = (cx: number, cy: number, r: number, turn: number): string => `${(cx + r * Math.sin(turn)).toFixed(2)} ${(cy - r * Math.cos(turn)).toFixed(2)}`;

/** A ring piece. Angles in radians from twelve o'clock, clockwise. */
export function arc(cx: number, cy: number, outer: number, inner: number, start: number, end: number): string {
  const stop = Math.min(end, start + Math.PI * 2 - 1e-4);
  const large = stop - start > Math.PI ? 1 : 0;
  return `M${point(cx, cy, outer, start)}A${outer} ${outer} 0 ${large} 1 ${point(cx, cy, outer, stop)}L${point(cx, cy, inner, stop)}A${inner} ${inner} 0 ${large} 0 ${point(cx, cy, inner, start)}Z`;
}

/** Cuts a text to about this many pixels at 12px type. */
export function clip(text: string, width: number): string {
  const letters = Math.max(1, Math.floor(width / 6.4));
  return text.length <= letters ? text : `${text.slice(0, Math.max(1, letters - 1))}…`;
}
