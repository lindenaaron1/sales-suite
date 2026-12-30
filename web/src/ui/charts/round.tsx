import { formatNumber, formatShort } from '../format';
import { inkOn } from './bar';
import { ChartFrame, markProps, type ChartProps } from './frame';
import { RANGE_COLORS, colorAt } from './palettes';
import { arc } from './scale';

export interface Slice { readonly name: string; readonly value: number; readonly color?: string }
export interface SliceChartProps extends ChartProps { readonly slices: readonly Slice[]; readonly valueLabel?: string; /** Heading of the legend: the field the slices are grouped by. */ readonly groupLabel?: string }

const percent = (v: number, total: number): string => (total > 0 ? `${((v / total) * 100).toFixed(1).replace(/\.0$/, '')}%` : '0%');

/** A ring with the total in the middle. */
export function DonutChart({ slices, valueLabel = 'Record Count', groupLabel, palette = 'aurora', showValues, legend = 'right', format = (n) => formatShort(n), formatFull = (n) => formatNumber(n), onPick, ...frame }: SliceChartProps) {
  const shown = slices.filter((s) => s.value > 0);
  const total = shown.reduce((a, s) => a + s.value, 0);
  const color = (s: Slice): string => s.color ?? colorAt(palette, slices.indexOf(s));
  return (
    <ChartFrame {...frame} legendAt={legend} legendTitle={groupLabel} legendItems={slices.map((s) => ({ name: s.name, color: color(s) }))} table={{ head: [groupLabel ?? '', valueLabel, '%'], rows: slices.map((s) => [s.name, formatFull(s.value), percent(s.value, total)]) }} empty={total === 0} draw={(w, h, tip) => {
      const r = Math.max(20, Math.min(w, h) / 2 - 8);
      const inner = r * 0.62;
      let turn = 0;
      return (
        <>
          {shown.map((s) => {
            const start = turn;
            turn += (s.value / total) * Math.PI * 2;
            const mid = (start + turn) / 2;
            const at = { x: w / 2 + Math.sin(mid) * (r + inner) / 2, y: h / 2 - Math.cos(mid) * (r + inner) / 2 };
            return (
              <g key={s.name}>
                <path d={arc(w / 2, h / 2, r, inner, start, turn)} fill={color(s)} stroke="var(--sf-chart-surface)" strokeWidth={shown.length > 1 ? 1.5 : 0} {...markProps(`${s.name}: ${formatFull(s.value)} (${percent(s.value, total)})`, onPick ? () => onPick({ category: s.name }) : undefined)} {...tip({ ...at, title: s.name, rows: [{ name: valueLabel, value: `${formatFull(s.value)} (${percent(s.value, total)})`, color: color(s) }] })} />
                {showValues && (turn - start) * r > 28 ? <text className="sf-value-inside" x={at.x} y={at.y + 4} textAnchor="middle" style={{ fill: inkOn(color(s)) }}>{format(s.value)}</text> : null}
              </g>
            );
          })}
          <text className="sf-donut-total" x={w / 2} y={h / 2 + inner * 0.14} textAnchor="middle" style={{ fontSize: Math.max(14, inner * 0.42) }}>{format(total)}</text>
        </>
      );
    }} />
  );
}

/** Stages from top to bottom, each as wide as its share. */
export function FunnelChart({ slices, valueLabel = 'Record Count', groupLabel, palette = 'aurora', showValues, legend = 'right', format = (n) => formatShort(n), formatFull = (n) => formatNumber(n), onPick, ...frame }: SliceChartProps) {
  const shown = slices.filter((s) => s.value > 0);
  const total = shown.reduce((a, s) => a + s.value, 0);
  const color = (s: Slice): string => s.color ?? colorAt(palette, slices.indexOf(s));
  return (
    <ChartFrame {...frame} legendAt={legend} legendTitle={groupLabel} legendItems={slices.map((s) => ({ name: s.name, color: color(s) }))} table={{ head: [groupLabel ?? '', valueLabel], rows: slices.map((s) => [s.name, formatFull(s.value)]) }} empty={total === 0} draw={(w, h, tip) => {
      // One long funnel cut into pieces whose heights are the shares.
      const top = Math.min(w - 16, 420);
      const neck = top * 0.2;
      const width = (y: number): number => top - (top - neck) * (y / h);
      let y = 0;
      return shown.map((s, i) => {
        const y0 = y;
        const y1 = (y += (s.value / total) * h) - (i < shown.length - 1 ? 2 : 0);
        const mid = (y0 + y1) / 2;
        const c = w / 2;
        return (
          <g key={s.name}>
            <polygon points={`${c - width(y0) / 2},${y0} ${c + width(y0) / 2},${y0} ${c + width(y1) / 2},${y1} ${c - width(y1) / 2},${y1}`} fill={color(s)} {...markProps(`${s.name}: ${formatFull(s.value)}`, onPick ? () => onPick({ category: s.name }) : undefined)} {...tip({ x: c, y: mid, title: s.name, rows: [{ name: valueLabel, value: `${formatFull(s.value)} (${percent(s.value, total)})`, color: color(s) }] })} />
            {showValues && y1 - y0 > 16 ? <text className="sf-value-inside" x={c} y={mid + 4} textAnchor="middle" style={{ fill: inkOn(color(s)) }}>{format(s.value)}</text> : null}
          </g>
        );
      });
    }} />
  );
}

/** Up to three stretches of a scale; `to` is where each one ends. */
export interface ValueRange { readonly to: number; readonly color: string }
export function rangeColor(value: number, ranges: readonly ValueRange[]): string | undefined {
  return (ranges.find((r) => value < r.to) ?? ranges.at(-1))?.color;
}
export const threeRanges = (first: number, second: number, max: number): ValueRange[] => [{ to: first, color: RANGE_COLORS.low }, { to: second, color: RANGE_COLORS.middle }, { to: max, color: RANGE_COLORS.high }];

export interface GaugeChartProps extends ChartProps {
  readonly value: number;
  readonly min?: number;
  readonly max?: number;
  readonly ranges?: readonly ValueRange[];
  readonly valueLabel?: string;
}

/** A half circle with a needle. */
export function GaugeChart({ value, min = 0, max = 100, ranges, valueLabel = 'Value', format = (n) => formatShort(n), formatFull = (n) => formatNumber(n), onPick, palette = 'aurora', legend: _legend, showValues: _show, ...frame }: GaugeChartProps) {
  const parts = ranges ?? [{ to: max, color: colorAt(palette, 0) }];
  const turn = (v: number): number => -Math.PI / 2 + (Math.max(min, Math.min(max, v)) - min) / (max - min || 1) * Math.PI;
  return (
    <ChartFrame {...frame} legendAt="none" legendItems={[]} table={{ head: ['', valueLabel], rows: [[valueLabel, formatFull(value)]] }} empty={false} draw={(w, h, tip) => {
      const r = Math.max(24, Math.min(w / 2 - 28, h - 48));
      const cy = r + 12;
      const cx = w / 2;
      let from = min;
      const needle = turn(value);
      const tipAt = (rr: number, a: number): string => `${cx + rr * Math.sin(a)},${cy - rr * Math.cos(a)}`;
      return (
        <g {...markProps(`${valueLabel}: ${formatFull(value)}, from ${formatFull(min)} to ${formatFull(max)}`, onPick ? () => onPick({ category: valueLabel }) : undefined)} {...tip({ x: cx, y: cy - r / 2, title: valueLabel, rows: [{ name: 'Value', value: formatFull(value) }] })}>
          {parts.map((p) => { const a = turn(from); const b = turn(p.to); from = p.to; return b > a ? <path key={p.to} d={arc(cx, cy, r, r * 0.68, a, b)} fill={p.color} stroke="var(--sf-chart-surface)" strokeWidth={1} /> : null; })}
          {[min, ...parts.map((p) => p.to).filter((to) => to > min && to < max), max].map((v, i, all) => <text key={v} x={cx + (r + 8) * Math.sin(turn(v))} y={cy - (r + 4) * Math.cos(turn(v)) + (i === 0 || i === all.length - 1 ? 14 : 0)} textAnchor={i === 0 || i === all.length - 1 ? 'middle' : turn(v) < 0 ? 'end' : 'start'}>{format(v)}</text>)}
          <polygon className="sf-needle" points={`${tipAt(r * 0.9, needle)} ${tipAt(5, needle + Math.PI / 2)} ${tipAt(5, needle - Math.PI / 2)}`} />
          <circle className="sf-needle" cx={cx} cy={cy} r={5} />
          <text className="sf-gauge-value" x={cx} y={cy + 30} textAnchor="middle">{format(value)}</text>
        </g>
      );
    }} />
  );
}

export interface MetricProps extends Pick<ChartProps, 'title' | 'subtitle' | 'footer' | 'height' | 'theme' | 'format' | 'onPick' | 'className'> {
  readonly value: number | null;
  /** Colours the number by the stretch it falls in. */
  readonly ranges?: readonly ValueRange[];
}

/** One large number. */
export function MetricChart({ value, ranges, title, subtitle, footer, height = 160, theme, format = (n) => formatShort(n), onPick, className }: MetricProps) {
  const text = value === null ? '-' : format(value);
  const color = value !== null && ranges ? rangeColor(value, ranges) : undefined;
  return (
    <figure className={['sf-chart', theme === 'dark' && 'sf-chart_dark', className].filter(Boolean).join(' ')}>
      {title ? <figcaption className="sf-chart-title">{title}</figcaption> : null}
      {subtitle ? <p className="sf-chart-subtitle">{subtitle}</p> : null}
      <div className="sf-metric" style={{ height }}>
        {onPick ? <button type="button" className="sf-metric-value" style={{ color }} onClick={() => onPick({ category: title ?? '' })}>{text}</button> : <span className="sf-metric-value" style={{ color }}>{text}</span>}
      </div>
      {footer ? <div className="sf-chart-footer">{footer}</div> : null}
    </figure>
  );
}
