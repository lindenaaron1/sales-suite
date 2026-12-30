import { formatNumber, formatShort } from '../format';
import { ChartFrame, markProps, type ChartProps } from './frame';
import { colorAt } from './palettes';
import { clip, extent, linear, niceTicks, stackAt, type Series } from './scale';

export interface CategoryChartProps extends ChartProps {
  readonly categories: readonly string[];
  readonly series: readonly Series[];
  readonly categoryLabel?: string;
  readonly valueLabel?: string;
  /** A dashed line across the chart at this value. */
  readonly reference?: { readonly value: number; readonly label?: string };
}
export interface BarChartProps extends CategoryChartProps {
  /** "bar": lying (a horizontal bar). "column": standing. */
  readonly direction?: 'bar' | 'column';
  readonly stacked?: boolean;
}

/** Bars and columns, side by side or stacked. */
export function BarChart({ categories, series, direction = 'bar', stacked, categoryLabel, valueLabel, reference, palette = 'aurora', showValues, legend = 'right', format = (n) => formatShort(n), formatAxis = format, formatFull = (n) => formatNumber(n), onPick, ...frame }: BarChartProps) {
  const color = (i: number): string => series[i]!.color ?? colorAt(palette, i);
  const lying = direction === 'bar';
  const [min, max] = extent(series, categories.length, Boolean(stacked));
  const table = { head: [categoryLabel ?? '', ...series.map((s) => s.name)], rows: categories.map((c, i) => [c, ...series.map((s) => (s.values[i] == null ? '' : formatFull(s.values[i]!)))]) };
  return (
    <ChartFrame {...frame} legendAt={series.length > 1 ? legend : 'none'} legendItems={series.map((s, i) => ({ name: s.name, color: color(i) }))} table={table} empty={categories.length === 0} draw={(w, h, tip) => {
      const longest = Math.max(...categories.map((c) => c.length), 1);
      const side = lying ? Math.min(w * 0.35, longest * 6.6 + 12) : 44;
      // The numbers of lying bars stand above them.
      const area = { left: side + (lying && categoryLabel ? 16 : valueLabel && !lying ? 16 : 0), right: w - (showValues && lying ? 44 : 20), top: lying ? 24 + (valueLabel ? 20 : 0) : showValues ? 18 : 8, bottom: lying ? h - 8 : h - 24 - (categoryLabel ? 16 : 0) };
      const ticks = niceTicks(min, Math.max(max, reference?.value ?? 0), lying ? Math.min(7, Math.max(3, Math.floor((area.right - area.left) / 60))) : 5);
      const value = lying ? linear(ticks[0]!, ticks.at(-1)!, area.left, area.right) : linear(ticks[0]!, ticks.at(-1)!, area.bottom, area.top);
      const band = ((lying ? area.bottom - area.top : area.right - area.left) / categories.length);
      const thick = Math.min(band * 0.8, 80 * (stacked ? 1 : series.length));
      const bar = stacked ? thick : thick / series.length;
      // Labels under narrow columns: every second, third, ... one.
      const every = lying ? Math.max(1, Math.ceil(16 / band)) : Math.max(1, Math.ceil(Math.min(longest * 6.6 + 8, 64) / band));
      return (
        <>
          {ticks.map((t) => (lying
            ? <g key={t}><line className="sf-grid" x1={value(t)} x2={value(t)} y1={area.top} y2={area.bottom} /><text x={value(t)} y={area.top - 8} textAnchor="middle">{formatAxis(t)}</text></g>
            : <g key={t}><line className="sf-grid" x1={area.left} x2={area.right} y1={value(t)} y2={value(t)} /><text x={area.left - 6} y={value(t) + 4} textAnchor="end">{formatAxis(t)}</text></g>))}
          {categories.map((c, ci) => {
            const mid = (lying ? area.top : area.left) + band * (ci + 0.5);
            const stack = stacked ? stackAt(series, ci) : null;
            return (
              <g key={`${c}${ci}`}>
                {ci % every === 0 ? (lying ? <text x={area.left - 6} y={mid + 4} textAnchor="end">{clip(c, side - 8)}<title>{c}</title></text> : <text x={mid} y={area.bottom + 16} textAnchor="middle">{clip(c, band * every - 4)}<title>{c}</title></text>) : null}
                {series.map((s, si) => {
                  const v = s.values[ci];
                  if (v == null || v === 0) return null;
                  const from = value(stack ? stack[si]!.from : 0);
                  const to = value(stack ? stack[si]!.to : v);
                  const at = mid - thick / 2 + (stacked ? 0 : si * bar);
                  // A one-pixel gap keeps neighbours apart.
                  const box = lying ? { x: Math.min(from, to), y: at, width: Math.max(1, Math.abs(to - from) - (stack ? 1 : 0)), height: Math.max(1, bar - 1) } : { x: at, y: Math.min(from, to), width: Math.max(1, bar - 1), height: Math.max(1, Math.abs(to - from) - (stack ? 1 : 0)) };
                  const x = box.x + box.width / 2;
                  const y = box.y + box.height / 2;
                  const label = format(v);
                  const inside = Boolean(stack);
                  const fits = inside ? box.width > label.length * 7 + 4 && box.height > 14 : lying || box.width > label.length * 6;
                  return (
                    <g key={s.name}>
                      <rect {...box} fill={color(si)} {...markProps(`${c}${series.length > 1 ? `, ${s.name}` : ''}: ${formatFull(v)}`, onPick ? () => onPick({ category: c, series: s.name }) : undefined)} {...tip({ x, y, title: c, rows: [{ name: s.name, value: formatFull(v), color: color(si) }] })} />
                      {showValues && fits ? <text className={inside ? 'sf-value-inside' : 'sf-value'} style={inside ? { fill: inkOn(color(si)) } : undefined} x={inside || !lying ? x : box.x + box.width + 4} y={inside || lying ? y + 4 : box.y - 4} textAnchor={inside || !lying ? 'middle' : 'start'}>{label}</text> : null}
                    </g>
                  );
                })}
              </g>
            );
          })}
          <line className="sf-axis" {...(lying ? { x1: value(0), x2: value(0), y1: area.top, y2: area.bottom } : { x1: area.left, x2: area.right, y1: value(0), y2: value(0) })} />
          <Reference reference={reference} at={value} area={area} lying={lying} format={format} />
          <AxisNames x={lying ? valueLabel : categoryLabel} y={lying ? categoryLabel : valueLabel} area={area} at={lying ? 12 : h - 4} />
        </>
      );
    }} />
  );
}

export interface Area { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number }

export function Reference({ reference, at, area, lying, format }: { readonly reference: CategoryChartProps['reference']; readonly at: (v: number) => number; readonly area: Area; readonly lying: boolean; readonly format: (n: number) => string }) {
  if (!reference) return null;
  const p = at(reference.value);
  return (
    <g>
      <line className="sf-reference" {...(lying ? { x1: p, x2: p, y1: area.top, y2: area.bottom } : { x1: area.left, x2: area.right, y1: p, y2: p })} />
      <text x={lying ? p + 4 : area.right} y={lying ? area.top + 8 : p - 4} textAnchor={lying ? 'start' : 'end'}>{[reference.label, format(reference.value)].filter(Boolean).join(' ')}</text>
    </g>
  );
}

/** `at`: the height at which the name of the lying axis stands. */
export function AxisNames({ x, y, area, at }: { readonly x?: string; readonly y?: string; readonly area: Area; readonly at: number }) {
  const mid = (area.top + area.bottom) / 2;
  return <>{x ? <text className="sf-axis-name" x={(area.left + area.right) / 2} y={at} textAnchor="middle">{x}</text> : null}{y ? <text className="sf-axis-name" x={12} y={mid} textAnchor="middle" transform={`rotate(-90 12 ${mid})`}>{y}</text> : null}</>;
}

/** White or near-black, whichever reads better on the colour. */
export function inkOn(hex: string): string {
  const [r = 0, g = 0, b = 0] = (hex.match(/[0-9a-f]{2}/gi) ?? []).map((h) => { const c = parseInt(h, 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.059 ? '#FFFFFF' : '#181818';
}
