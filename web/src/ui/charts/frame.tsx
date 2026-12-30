import { useLayoutEffect, useRef, useState, type FocusEvent, type MouseEvent, type ReactNode } from 'react';
import { cx } from '../core/cx';
import type { PaletteName } from './palettes';

export interface ChartPick { readonly category: string; readonly series?: string }

/** What every chart accepts. */
export interface ChartProps {
  readonly title?: string;
  readonly subtitle?: string;
  readonly footer?: ReactNode;
  readonly height?: number;
  readonly palette?: PaletteName;
  readonly showValues?: boolean;
  readonly legend?: 'right' | 'bottom' | 'none';
  readonly theme?: 'light' | 'dark';
  /** How a value reads beside a mark; the tooltip and the table use `formatFull`. */
  readonly format?: (n: number) => string;
  readonly formatFull?: (n: number) => string;
  /** How the numbers along an axis read, all in one writing. Without it: as `format`. */
  readonly formatAxis?: (n: number) => string;
  /** A press on a part of the chart (opens the report filtered to it). */
  readonly onPick?: (pick: ChartPick) => void;
  /** Shows a real table instead of the drawing: "Enable table equivalent for screen reader users". */
  readonly asTable?: boolean;
  readonly className?: string;
}

export interface Tip { readonly x: number; readonly y: number; readonly title: string; readonly rows: ReadonlyArray<{ readonly name: string; readonly value: string; readonly color?: string }> }
export interface LegendItem { readonly name: string; readonly color: string }
export interface TableData { readonly head: readonly string[]; readonly rows: ReadonlyArray<readonly string[]> }

interface FrameProps extends Pick<ChartProps, 'title' | 'subtitle' | 'footer' | 'height' | 'theme' | 'asTable' | 'className'> {
  readonly legendAt: 'right' | 'bottom' | 'none';
  readonly legendItems: readonly LegendItem[];
  readonly legendTitle?: string;
  readonly table: TableData;
  readonly empty: boolean;
  readonly draw: (width: number, height: number, tip: (t: Tip) => TipHandlers) => ReactNode;
}
export interface TipHandlers {
  readonly onMouseMove: (e: MouseEvent) => void;
  readonly onMouseLeave: () => void;
  readonly onFocus: (e: FocusEvent) => void;
  readonly onBlur: () => void;
}

/** Title, legend, tooltip and table around a drawing that fills the width it gets. */
export function ChartFrame({ title, subtitle, footer, height = 240, theme = 'light', asTable, className, legendAt, legendItems, legendTitle, table, empty, draw }: FrameProps) {
  const box = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [tip, setTip] = useState<Tip | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, [asTable, empty]);
  const handlers = (t: Tip): TipHandlers => ({
    onMouseMove: (e) => { const r = box.current!.getBoundingClientRect(); setTip({ ...t, x: e.clientX - r.left, y: e.clientY - r.top }); },
    onMouseLeave: () => setTip(null), onFocus: () => setTip(t), onBlur: () => setTip(null),
  });
  const list = legendItems.length > 0 && legendAt !== 'none' && !asTable && !empty ? (
    <ul className="sf-chart-legend">{legendTitle ? <li className="sf-chart-legend-title">{legendTitle}</li> : null}{legendItems.map((l) => <li key={l.name} title={l.name}><i style={{ background: l.color }} /><span className="slds-truncate">{l.name}</span></li>)}</ul>
  ) : null;
  return (
    <figure className={cx('sf-chart', theme === 'dark' && 'sf-chart_dark', className)}>
      {title ? <figcaption className="sf-chart-title">{title}</figcaption> : null}
      {subtitle ? <p className="sf-chart-subtitle">{subtitle}</p> : null}
      {empty ? <div className="sf-chart-empty" style={{ height }}>No chart data.</div> : asTable ? (
        <div className="sf-chart-table"><table><thead><tr>{table.head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead><tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => (j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j}>{c}</td>))}</tr>)}</tbody></table></div>
      ) : (
        <div className={cx('sf-chart-body', `sf-chart-body_${legendAt}`)}>
          <div ref={box} className="sf-chart-plot" style={{ height }}>
            {width > 0 ? <svg width={width} height={height} role="group" aria-label={title ?? 'Chart'}>{draw(width, height, handlers)}</svg> : null}
            {tip ? (
              <div className="sf-chart-tip" role="status" style={{ left: tip.x, top: tip.y, transform: `translate(${tip.x > width / 2 ? 'calc(-100% - 12px)' : '12px'}, -50%)` }}>
                <strong>{tip.title}</strong>
                {tip.rows.map((r) => <div key={r.name}>{r.color ? <i style={{ background: r.color }} /> : null}<span>{r.name}</span><b>{r.value}</b></div>)}
              </div>
            ) : null}
          </div>
          {list}
        </div>
      )}
      {footer ? <div className="sf-chart-footer">{footer}</div> : null}
    </figure>
  );
}

/** A part of a chart that can be pressed, also with Enter. */
export function markProps(label: string, press: (() => void) | undefined) {
  return {
    tabIndex: 0, role: press ? 'button' : 'img', 'aria-label': label, className: cx('sf-mark', press && 'sf-mark_press'), onClick: press,
    onKeyDown: press ? (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); press(); } } : undefined,
  };
}
