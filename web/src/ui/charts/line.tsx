import { formatNumber, formatShort } from '../format';
import { AxisNames, Reference, type CategoryChartProps } from './bar';
import { ChartFrame, markProps, type ChartProps } from './frame';
import { colorAt } from './palettes';
import { clip, extent, linear, niceTicks } from './scale';

/** Lines over time or another order. Hovering shows every line's value at that place. */
export function LineChart({ categories, series, categoryLabel, valueLabel, reference, palette = 'aurora', showValues, legend = 'right', format = (n) => formatShort(n), formatFull = (n) => formatNumber(n), formatAxis = format, onPick, ...frame }: CategoryChartProps) {
  const color = (i: number): string => series[i]!.color ?? colorAt(palette, i);
  const [min, max] = extent(series, categories.length, false);
  const ticks = niceTicks(min, Math.max(max, reference?.value ?? 0));
  const table = { head: [categoryLabel ?? '', ...series.map((s) => s.name)], rows: categories.map((c, i) => [c, ...series.map((s) => (s.values[i] == null ? '' : formatFull(s.values[i]!)))]) };
  return (
    <ChartFrame {...frame} legendAt={series.length > 1 ? legend : 'none'} legendItems={series.map((s, i) => ({ name: s.name, color: color(i) }))} table={table} empty={categories.length === 0} draw={(w, h, tip) => {
      const area = { left: 44 + (valueLabel ? 16 : 0), right: w - 16, top: 16, bottom: h - 24 - (categoryLabel ? 16 : 0) };
      const y = linear(ticks[0]!, ticks.at(-1)!, area.bottom, area.top);
      const step = categories.length > 1 ? (area.right - area.left - 24) / (categories.length - 1) : 0;
      const x = (i: number): number => (categories.length > 1 ? area.left + 12 + i * step : (area.left + area.right) / 2);
      const every = Math.max(1, Math.ceil(Math.min(Math.max(...categories.map((c) => c.length)) * 6.4 + 12, 110) / Math.max(step, 1)));
      return (
        <>
          {ticks.map((t) => <g key={t}><line className="sf-grid" x1={area.left} x2={area.right} y1={y(t)} y2={y(t)} /><text x={area.left - 6} y={y(t) + 4} textAnchor="end">{formatAxis(t)}</text></g>)}
          {categories.map((c, i) => (i % every === 0 ? <text key={`${c}${i}`} x={x(i)} y={area.bottom + 16} textAnchor="middle">{clip(c, Math.max(48, step * every - 4))}</text> : null))}
          <line className="sf-axis" x1={area.left} x2={area.right} y1={y(0)} y2={y(0)} />
          {series.map((s, si) => {
            // A missing value leaves a gap in the line.
            let pen = 'M';
            const d = s.values.map((v, i) => { if (v == null) { pen = 'M'; return ''; } const p = `${pen}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = 'L'; return p; }).join('');
            return <path key={s.name} d={d} fill="none" stroke={color(si)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />;
          })}
          {categories.map((c, i) => <rect key={`${c}${i}h`} x={x(i) - Math.max(step, 24) / 2} y={area.top} width={Math.max(step, 24)} height={area.bottom - area.top} fill="transparent" {...tip({ x: x(i), y: area.top + 24, title: c, rows: series.flatMap((s, si) => (s.values[i] == null ? [] : [{ name: s.name, value: formatFull(s.values[i]!), color: color(si) }])) })} />)}
          {series.map((s, si) => s.values.map((v, i) => (v == null ? null : (
            <g key={`${s.name}${i}`}>
              <circle cx={x(i)} cy={y(v)} r={4} fill={color(si)} stroke="var(--sf-chart-surface)" strokeWidth={1.5} {...markProps(`${categories[i]}, ${s.name}: ${formatFull(v)}`, onPick ? () => onPick({ category: categories[i]!, series: s.name }) : undefined)} {...tip({ x: x(i), y: y(v), title: categories[i]!, rows: [{ name: s.name, value: formatFull(v), color: color(si) }] })} />
              {showValues ? <text className="sf-value" x={x(i)} y={y(v) - 8} textAnchor="middle">{format(v)}</text> : null}
            </g>
          ))))}
          <Reference reference={reference} at={y} area={area} lying={false} format={format} />
          <AxisNames x={categoryLabel} y={valueLabel} area={area} at={h - 4} />
        </>
      );
    }} />
  );
}

export interface ScatterPoint { readonly label: string; readonly x: number; readonly y: number; readonly group?: string }
export interface ScatterChartProps extends ChartProps {
  readonly points: readonly ScatterPoint[];
  readonly xLabel?: string;
  readonly yLabel?: string;
  readonly formatX?: (n: number) => string;
}

export function ScatterChart({ points, xLabel = 'X', yLabel = 'Y', palette = 'aurora', legend = 'right', format = (n) => formatShort(n), formatFull = (n) => formatNumber(n), formatAxis = format, formatX = formatAxis, onPick, showValues, ...frame }: ScatterChartProps) {
  const groups = [...new Set(points.map((p) => p.group ?? ''))];
  const color = (p: ScatterPoint): string => colorAt(palette, groups.indexOf(p.group ?? ''));
  const xs = niceTicks(Math.min(...points.map((p) => p.x)), Math.max(...points.map((p) => p.x)));
  const ys = niceTicks(Math.min(...points.map((p) => p.y)), Math.max(...points.map((p) => p.y)));
  return (
    <ChartFrame {...frame} legendAt={groups.length > 1 ? legend : 'none'} legendItems={groups.map((g, i) => ({ name: g, color: colorAt(palette, i) }))} table={{ head: ['', xLabel, yLabel], rows: points.map((p) => [p.label, formatFull(p.x), formatFull(p.y)]) }} empty={points.length === 0} draw={(w, h, tip) => {
      const area = { left: 60, right: w - 16, top: 8, bottom: h - 40 };
      const x = linear(xs[0]!, xs.at(-1)!, area.left, area.right);
      const y = linear(ys[0]!, ys.at(-1)!, area.bottom, area.top);
      return (
        <>
          {ys.map((t) => <g key={`y${t}`}><line className="sf-grid" x1={area.left} x2={area.right} y1={y(t)} y2={y(t)} /><text x={area.left - 6} y={y(t) + 4} textAnchor="end">{formatAxis(t)}</text></g>)}
          {xs.map((t) => <g key={`x${t}`}><line className="sf-grid" x1={x(t)} x2={x(t)} y1={area.top} y2={area.bottom} /><text x={x(t)} y={area.bottom + 16} textAnchor="middle">{formatX(t)}</text></g>)}
          {points.map((p, i) => (
            <g key={`${p.label}${i}`}>
              <circle cx={x(p.x)} cy={y(p.y)} r={5} fill={color(p)} fillOpacity={0.8} stroke="var(--sf-chart-surface)" {...markProps(`${p.label}: ${formatFull(p.x)}, ${formatFull(p.y)}`, onPick ? () => onPick({ category: p.label, series: p.group }) : undefined)} {...tip({ x: x(p.x), y: y(p.y), title: p.label, rows: [{ name: xLabel, value: formatFull(p.x) }, { name: yLabel, value: formatFull(p.y) }] })} />
              {showValues ? <text className="sf-value" x={x(p.x)} y={y(p.y) - 8} textAnchor="middle">{clip(p.label, 80)}</text> : null}
            </g>
          ))}
          <AxisNames x={xLabel} y={yLabel} area={area} at={h - 4} />
        </>
      );
    }} />
  );
}
