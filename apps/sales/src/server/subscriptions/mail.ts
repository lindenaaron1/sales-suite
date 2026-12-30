import type { DashboardResult, ReportResult } from '@sales-suite/platform/api';
import { readDashboard, type ReportChart } from '@sales-suite/platform/reports';
import { momentText } from '../records/display.js';

/** A mail is a summary. Everything else is one click away. */
const MOST_ROWS = 50;

export interface Words { readonly subject: string; readonly text: string; readonly html: string }
interface Table { readonly head: readonly string[]; readonly rows: readonly (readonly string[])[]; readonly left: number }
interface Part { readonly title: string; readonly big?: string; readonly table?: Table; readonly note?: string }

const table = (head: readonly string[], rows: readonly (readonly string[])[], all = rows.length): Table => ({ head, rows: rows.slice(0, MOST_ROWS), left: Math.max(0, all - Math.min(rows.length, MOST_ROWS)) });

function chartPart(title: string, chart: ReportChart): Part {
  if (chart.kind === 'metric' || chart.kind === 'gauge') return { title, big: chart.total.label };
  if (chart.table) return { title, table: table(chart.table.columns.map((c) => c.label), chart.table.rows.map((r) => r.cells.map((c) => c.label))) };
  if (chart.points) return { title, table: table([chart.categoryLabel ?? '', chart.xLabel ?? '', chart.valueLabel], chart.points.map((p) => [p.label, numberText(p.x), numberText(p.y)])) };
  const names = chart.series.length > 1 ? chart.series.map((s) => s.label) : [chart.valueLabel];
  const rows = chart.categories.map((c, i) => [c.label, ...chart.series.map((s) => s.labels[i] ?? '')]);
  return { title, table: table([chart.categoryLabel ?? '', ...names], rows, rows.length + chart.hiddenCategories) };
}

const numberText = (value: number | null): string => (value === null ? '' : value.toLocaleString('en-US', { maximumFractionDigits: 2 }));

/** Each group of the outermost level with its count and totals, as the report writes them; the columns are the entries of a total. */
function groupsPart(result: ReportResult, title = 'Groups'): Part | null {
  if (result.groupsDown.length === 0) return null;
  const totalsOf = (key: string) => (result.totals[`${key}!T`] ?? []).map((t) => t.label);
  const heads = result.summaries?.map((s) => s.label) ?? (result.totals['T!T'] ?? []).map((t) => t.label);
  const groups = table([result.groupings?.down[0]?.label ?? '', ...heads], result.groupsDown.map((g) => [g.label, ...totalsOf(g.key)]));
  return { title, table: { ...groups, rows: [...groups.rows, ['Total', ...totalsOf('T')]] } };
}

function reportParts(result: ReportResult): Part[] {
  if (result.blocks) {
    // Formulas over several blocks belong to none of them.
    const formulas = result.summaries?.length ? groupsPart(result, 'All Blocks') : null;
    return [...(formulas ? [formulas] : []), ...result.blocks.flatMap(({ result: block }) => reportParts(block).map((p) => ({ ...p, title: `${block.label ?? block.name}: ${p.title}` })))];
  }
  const groups = groupsPart(result);
  const showsRows = result.rows.length > 0 && (result.show?.details !== false || !groups);
  return [
    ...(groups ? [groups] : []),
    ...(showsRows ? [{ title: 'Records', table: table(result.columns.map((c) => c.label), result.rows.map((r) => r.cells.map((c) => c.label)), result.rowCount) }] : []),
  ];
}

export function reportWords(label: string, result: ReportResult, link: string, timeZone: string): Words {
  return words({
    subject: `Report: ${label}`, title: label, link, button: 'View Report', lines: [`As of ${momentText(result.ranAt, timeZone)}`, `Total Records: ${numberText(result.rowCount)}`], parts: reportParts(result),
  });
}

export function dashboardWords({ dashboard, components, asOf, runningUser }: DashboardResult, link: string, timeZone: string): Words {
  const body = readDashboard(dashboard.body);
  const parts = body.widgets.flatMap((w): Part[] => {
    const got = components[w.id];
    if (!got) return [];
    if ('error' in got) return [{ title: w.title, note: got.error }];
    return got.chart ? [chartPart(w.title, got.chart)] : [];
  });
  return words({ subject: `Dashboard: ${body.title}`, title: body.title, link, button: 'View Dashboard', lines: [`As of ${momentText(asOf, timeZone)}${runningUser ? `. Viewing as ${runningUser.name}` : ''}`], parts });
}

interface Letter { readonly subject: string; readonly title: string; readonly link: string; readonly button: string; readonly lines: readonly string[]; readonly parts: readonly Part[] }

const FOOT = 'This e-mail is written because you subscribed. To change or stop it, open the page and choose Subscribe.';
const leftText = (left: number): string => `${numberText(left)} more ${left === 1 ? 'row is' : 'rows are'} not in this e-mail.`;

function words({ subject, title, link, button, lines, parts }: Letter): Words {
  const textPart = (p: Part): string => [
    p.title, ...(p.big !== undefined ? [p.big] : []), ...(p.note ? [p.note] : []),
    ...(p.table ? [p.table.head.join(' | '), ...p.table.rows.map((r) => r.join(' | ')), ...(p.table.left > 0 ? [leftText(p.table.left)] : [])] : []),
  ].join('\n');
  return { subject: subject.replace(/[\r\n]+/g, ' ').slice(0, 250), text: [title, ...lines, ...parts.map(textPart), `${button}: ${link}`, FOOT].join('\n\n'), html: htmlOf({ subject, title, link, button, lines, parts }) };
}

const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const CELL = 'padding:6px 8px;border-bottom:1px solid #e5e5e5;text-align:left;vertical-align:top';

/** Mail programs read styles only on the elements themselves. */
function htmlOf({ title, link, button, lines, parts }: Letter): string {
  const row = (tag: 'td' | 'th', cells: readonly string[]): string => `<tr>${cells.map((c) => `<${tag} style="${CELL}">${escaped(c)}</${tag}>`).join('')}</tr>`;
  const part = (p: Part): string => [
    `<h2 style="margin:24px 0 8px;font-size:16px">${escaped(p.title)}</h2>`,
    p.big !== undefined ? `<p style="margin:0;font-size:32px">${escaped(p.big)}</p>` : '',
    p.note ? `<p style="margin:0">${escaped(p.note)}</p>` : '',
    p.table ? `<table style="border-collapse:collapse;font-size:13px">${row('th', p.table.head)}${p.table.rows.map((r) => row('td', r)).join('')}</table>` : '',
    p.table && p.table.left > 0 ? `<p style="margin:8px 0 0;color:#5c5c5c">${leftText(p.table.left)}</p>` : '',
  ].join('');
  return [
    '<div style="font-family:Arial,sans-serif;color:#181818;font-size:14px">',
    `<h1 style="margin:0 0 4px;font-size:20px">${escaped(title)}</h1>`, ...lines.map((l) => `<p style="margin:0;color:#5c5c5c">${escaped(l)}</p>`),
    `<p style="margin:16px 0"><a href="${escaped(link)}" style="display:inline-block;padding:8px 16px;border-radius:4px;background:#0176d3;color:#ffffff;text-decoration:none">${button}</a></p>`,
    ...parts.map(part), `<p style="margin:24px 0 0;color:#5c5c5c;font-size:12px">${FOOT}</p>`, '</div>',
  ].join('\n');
}
