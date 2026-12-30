import type { ReactNode } from 'react';
import type { DashboardResult, ReportResult } from '../../../../../packages/platform/src/api';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { objects, text } from '../../../../../packages/platform/src/reports/body';
import { Button, ButtonIcon, cx, InlineAlert, RichText, Spinner, type PaletteName } from '../../../ui';
import { drillQuery, type Drill, type OnlyThese } from '../model/drill';
import { widgetKind } from '../model/dashboard';
import { To, usePlaces, useRecordHref } from '../places';
import { ChartView, WidgetTable } from '../view/ChartView';

export type WidgetAnswer = DashboardResult['components'][string];
export interface WidgetCardProps {
  readonly raw: JsonObject;
  /** Undefined while the numbers are on their way. */
  readonly answer: WidgetAnswer | undefined;
  readonly palette: PaletteName;
  /** The dashboard's own; a widget may have another. */
  readonly theme: 'light' | 'dark';
  /** The height of its place on the page. */
  readonly height: number;
  /** "As of ..." */
  readonly asOf: string | null;
  readonly loading?: boolean;
  /** What the dashboard's chosen filters ask of the report. */
  readonly only?: OnlyThese;
  readonly onRefresh?: () => void;
  readonly onExpand?: () => void;
  /** The builder's pencil and X; links lead nowhere there. */
  readonly tools?: ReactNode;
}

const isAnswer = (a: WidgetAnswer): a is ReportResult => !('error' in a);
/** What an outside address may be: a widget's own link is typed by a person. */
const safeLink = (link: string | null): string | null => (link && (/^https?:\/\//i.test(link) || /^\/(?!\/)/.test(link)) ? link : null);

/** One widget of a dashboard: a chart, a number, a table, words or a picture. */
export function WidgetCard({ raw, answer, palette, theme, height, asOf, loading = false, only = [], onRefresh, onExpand, tools }: WidgetCardProps) {
  const places = usePlaces();
  const recordHref = useRecordHref();
  const kind = widgetKind(raw);
  const own = text(raw['theme'])?.toLowerCase();
  const look = own === 'dark' || own === 'light' ? own : theme;
  const title = text(raw['title']) ?? text(raw['header']) ?? '';
  const subtitle = text(raw['subtitle']);
  const footer = text(raw['footer']);
  const editing = tools !== undefined;
  if (kind !== 'report') {
    return (
      <article className={cx('rp-widget', 'rp-widget_plain', look === 'dark' && 'rp-widget_dark')} aria-label={title || (kind === 'text' ? 'Text' : 'Image')}>
        {editing ? <div className="rp-widget-head"><span className="rp-widget-words" /><span className="rp-widget-tools">{tools}</span></div> : null}
        <div className="rp-widget-body rp-widget-body_scroll">{kind === 'text' ? <RichText html={text(raw['text']) ?? ''} pictures="any" /> : text(raw['image']) ? <img src={text(raw['image'])!} alt={text(raw['imageDescription']) ?? ''} /> : null}</div>
      </article>
    );
  }
  const chart = answer && isAnswer(answer) ? answer.chart ?? null : null;
  const report = text(raw['report']);
  const link = safeLink(text(raw['customLink']));
  const name = answer && isAnswer(answer) ? answer.label ?? report : report;
  const isTable = chart?.kind === 'table';
  const inner = Math.max(80, height - 44 - (subtitle ? 18 : 0) - (footer ? 18 : 0) - 34 - 8);
  const pick = editing || !report ? undefined : ({ value, label }: { readonly value: Drill['value']; readonly label: string }): void => {
    // Without a group of its own the widget shows the report's first one.
    const field = groupField(raw) ?? (answer && isAnswer(answer) ? answer.groupings?.down[0]?.name ?? null : null);
    places.go(places.view('report', report, drillQuery(field ? { field, value, label } : null, only) || undefined));
  };
  return (
    <article className={cx('rp-widget', look === 'dark' && 'rp-widget_dark')} aria-label={title || name || 'Widget'} aria-busy={loading}>
      <header className="rp-widget-head">
        <div className="rp-widget-words"><h2 className="rp-widget-title" title={title}>{title}</h2>{subtitle ? <p className="rp-widget-sub">{subtitle}</p> : null}</div>
        <span className="rp-widget-tools">
          {onRefresh ? <ButtonIcon icon="utility:refresh" size="small" label={`Refresh ${title}`} onClick={onRefresh} /> : null}
          {onExpand ? <ButtonIcon icon="utility:expand_alt" size="small" label={`Expand ${title}`} onClick={onExpand} /> : null}
          {tools}
        </span>
      </header>
      <div className={cx('rp-widget-body', isTable && 'rp-widget-body_scroll')}>
        {answer === undefined ? (loading ? <Spinner size="small" /> : null) : !isAnswer(answer) ? <InlineAlert variant="error">{answer.error}</InlineAlert>
          : chart?.table ? <WidgetTable table={chart.table} href={recordHref} />
            : chart ? <ChartView bare chart={chart} height={inner} palette={palette} theme={look} asTable={raw['accessibleTable'] === true || undefined} onPick={pick} /> : null}
      </div>
      {footer ? <p className="rp-widget-sub slds-p-horizontal_small">{footer}</p> : null}
      <footer className="rp-widget-foot">
        {report ? (editing ? <span>View Report ({name})</span> : link ? <a href={link} target={link.startsWith('/') ? undefined : '_blank'} rel="noreferrer">View Report ({name})</a> : <To href={places.view('report', report, drillQuery(null, only) || undefined)} title={name ?? undefined}>View Report ({name})</To>) : <Button variant="base" disabled>No report chosen</Button>}
        {asOf && !editing ? <span className="rp-weak" title={`As of ${asOf}`}>As of {asOf}</span> : null}
      </footer>
    </article>
  );
}

const groupField = (raw: JsonObject): string | null => {
  const g = raw['groupingColumn'];
  return Array.isArray(g) ? text(g[0]) : text(g) ?? text(objects(raw['groupingColumn'])[0]?.['field']);
};
