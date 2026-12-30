import { Fragment, useMemo, useState, type ReactNode } from 'react';
import type { ReportResult } from '../../../../../packages/platform/src/api';
import { cx, Icon, MenuButton, RichText, type MenuEntry } from '../../../ui';
import { countText } from './numbers';
import { joinedLines, linesOf, matrixOf, numberColumns, placeSummaries, showOf, type Cell, type GroupCell, type Line, type SummaryCell } from './table-model';

export interface ReportTableProps {
  readonly result: ReportResult;
  /** Leaves out detail rows past this many (the builder's preview). */
  readonly limit?: number;
  readonly recordHref?: (id: string | null) => string | null;
  /** The entries of a header's arrow. `block`: the place of a joined report's block. */
  readonly headerMenu?: (field: string, block: number | null) => readonly MenuEntry[];
  readonly sorted?: (field: string, block: number | null) => 'asc' | 'desc' | null;
  /** The entries behind a group's value ("Drill Down"). */
  readonly groupMenu?: (cell: GroupCell) => readonly MenuEntry[];
}

const NUMBERS = ['currency', 'percent', 'number', 'double', 'int'];
const numeric = (type: string): string | undefined => (NUMBERS.includes(type) ? 'rp-number' : undefined);

/** A report on its page: groups at the left, the records beside them, subtotals and the grand total. */
export function ReportTable(props: ReportTableProps) {
  const { result, limit } = props;
  const shown = useMemo(() => cut(result, limit), [result, limit]);
  if (result.format === 'JOINED') return <JoinedTable {...props} result={shown} />;
  if (result.format === 'MATRIX') return <MatrixTable {...props} result={shown} />;
  return <PlainTable {...props} result={shown} />;
}
const cut = (result: ReportResult, limit: number | undefined): ReportResult => (limit === undefined ? result : {
  ...result, rows: result.rows.slice(0, limit), ...(result.blocks && { blocks: result.blocks.map((b) => ({ ...b, result: cut(b.result, limit) })) }),
});

interface HeadProps extends Pick<ReportTableProps, 'headerMenu' | 'sorted'> {
  readonly field: string;
  readonly label: string;
  readonly type?: string;
  readonly block?: number | null;
  readonly isGroup?: boolean;
  readonly rowSpan?: number;
}
function Head({ field, label, type = 'string', block = null, isGroup, rowSpan, headerMenu, sorted }: HeadProps) {
  const direction = sorted?.(field, block) ?? null;
  const menu = headerMenu?.(field, block) ?? [];
  return (
    <th scope="col" rowSpan={rowSpan} className={cx(numeric(type), isGroup && 'rp-group-head')} aria-sort={direction === null ? undefined : direction === 'asc' ? 'ascending' : 'descending'}>
      <span className="rp-head">
        <span className="slds-truncate" title={label}>{label}</span>
        {direction ? <Icon name={direction === 'asc' ? 'utility:arrowup' : 'utility:arrowdown'} size="xx-small" title={direction === 'asc' ? 'Sorted ascending' : 'Sorted descending'} /> : null}
        {menu.length ? <MenuButton icon="utility:down" label={`Show actions for ${label}`} variant="bare" size="xx-small" items={menu} /> : null}
      </span>
    </th>
  );
}

const GroupValue = ({ cell, menu }: { readonly cell: GroupCell; readonly menu?: ReportTableProps['groupMenu'] }) => {
  const entries = menu?.(cell) ?? [];
  return (
    <span className="rp-group-value">
      <span>{cell.group.label}{cell.count === null ? null : ` (${cell.count})`}</span>
      {entries.length ? <MenuButton icon="utility:chevrondown" label={`Show actions for ${cell.group.label}`} variant="bare" size="x-small" align="start" items={entries} /> : null}
    </span>
  );
};
const groupCells = (groups: readonly (GroupCell | null)[], menu?: ReportTableProps['groupMenu']): ReactNode =>
  groups.map((g, i) => (g ? <th key={i} scope="rowgroup" rowSpan={g.span} className="rp-group"><GroupValue cell={g} menu={menu} /></th> : null));

const Value = ({ cell, href }: { readonly cell: Cell; readonly href: string | null }) => (cell.html ? <RichText html={cell.html} /> : href && cell.label ? <a href={href}>{cell.label}</a> : <>{cell.label || '-'}</>);
const Summary = ({ cells }: { readonly cells: readonly SummaryCell[] }) => <>{cells.map((c) => <span key={c.word} className="rp-summary"><i>{c.word}</i> {c.text}</span>)}</>;

function PlainTable({ result, recordHref, headerMenu, sorted, groupMenu }: ReportTableProps) {
  const lines = useMemo(() => linesOf(result), [result]);
  const groups = result.groupings?.down ?? [];
  const show = showOf(result);
  const { formulas } = placeSummaries(result);
  const heads = { headerMenu, sorted };
  const byGroups = groups.length > 0 && !show.details;
  const columns = byGroups ? numberColumns(result) : result.columns;
  return (
    <table className="rp-table">
      <thead>
        <tr>
          {groups.length === 0 ? <th scope="col" className="rp-row-number"><span className="slds-assistive-text">Row number</span></th> : null}
          {groups.map((g) => <Head key={g.name} field={g.name} label={g.label} isGroup {...heads} />)}
          {columns.map((c) => <Head key={c.name} field={c.name} label={c.label} type={c.type} {...(byGroups ? {} : heads)} />)}
          {byGroups ? null : formulas.map((f) => <Head key={f.info.name} field={f.info.name} label={f.info.label} type={f.info.type} />)}
        </tr>
      </thead>
      <tbody>{lines.map((line, i) => <PlainLine key={i} line={line} at={i} depth={groups.length} result={result} recordHref={recordHref} groupMenu={groupMenu} byGroups={byGroups} />)}</tbody>
    </table>
  );
}

interface PlainLineProps extends Pick<ReportTableProps, 'recordHref' | 'groupMenu'> { readonly line: Line; readonly at: number; readonly depth: number; readonly result: ReportResult; readonly byGroups: boolean }
function PlainLine({ line, at, depth, result, recordHref, groupMenu, byGroups }: PlainLineProps) {
  const { formulas } = placeSummaries(result);
  const start = <>{depth === 0 ? <td className="rp-row-number">{line.kind === 'detail' ? at + 1 : ''}</td> : null}{groupCells(line.groups, groupMenu)}</>;
  if (line.kind === 'detail') {
    const href = recordHref?.(line.recordId) ?? null;
    return <tr>{start}{line.cells.map((c, i) => <td key={i} className={numeric(result.columns[i]?.type ?? '')}><Value cell={c} href={i === firstText(result) ? href : null} /></td>)}{formulas.map((f) => <td key={f.info.name} />)}</tr>;
  }
  if (line.kind === 'group') {
    const columns = numberColumns(result);
    return <tr>{start}{line.numbers.map((n, i) => <td key={i} className={numeric(columns[i]!.type)}>{n}</td>)}</tr>;
  }
  const label = line.kind === 'total' ? 'Total' : 'Subtotal';
  const count = line.count === null ? null : <span className="rp-summary"><i>Count</i> {countText(line.count)}</span>;
  if (byGroups) {
    const totals = result.totals[line.key];
    return (
      <tr className={`rp-${line.kind}`}>
        <th scope="row" colSpan={depth - line.level}>{label}</th>
        {numberColumns(result).map((c) => <td key={c.name} className={numeric(c.type)}>{totals?.[(result.summaries ?? []).indexOf(c)]?.label}</td>)}
      </tr>
    );
  }
  // Without groups the row number's column holds the word; with groups it stands under the group it closes.
  return (
    <tr className={`rp-${line.kind}`}>
      {depth === 0 ? <td className="rp-row-number" /> : null}
      {depth - line.level > 0 ? <th scope="row" colSpan={depth - line.level}>{label} {count}</th> : null}
      {line.cells.map((c, i) => <td key={i} className={numeric(result.columns[i]?.type ?? '')}>{i === 0 && depth - line.level <= 0 ? <><b>{label}</b> {count}</> : null}<Summary cells={c} /></td>)}
      {line.formulas.map((f, i) => <td key={`f${i}`} className="rp-number">{f}</td>)}
    </tr>
  );
}

const firstText = (result: ReportResult): number => Math.max(0, result.columns.findIndex((c) => /(^|[.$])(Name|Company|Subject)$/.test(c.name)));

/** Row groups by column groups; the records of the cell that is pressed stand below. */
function MatrixTable({ result, recordHref, headerMenu, sorted, groupMenu }: ReportTableProps) {
  const { heads, columns, lines } = useMemo(() => matrixOf(result), [result]);
  const [picked, setPicked] = useState<string | null>(null);
  const down = result.groupings?.down ?? [];
  const across = result.groupings?.across ?? [];
  const numbers = numberColumns(result);
  const show = showOf(result);
  const text = (key: string, i: number): string => result.totals[key]?.[(result.summaries ?? []).indexOf(numbers[i]!)]?.label ?? '';
  const inside = (key: string, open: string): boolean => open === 'T' || key === open || key.startsWith(`${open}_`);
  const rows = result.rows.filter((r) => {
    if (picked === null) return true;
    const [d, a] = r.group.split('!');
    const [pd, pa] = picked.split('!');
    return inside(d!, pd!) && inside(a!, pa!);
  });
  return (
    <>
      <table className="rp-table rp-matrix">
        <thead>
          {heads.map((row, level) => (
            <tr key={level}>
              {level === 0 ? down.map((g) => <Head key={g.name} field={g.name} label={g.label} rowSpan={heads.length + (numbers.length > 1 ? 1 : 0)} isGroup headerMenu={headerMenu} sorted={sorted} />) : null}
              {row.map((h, i) => <th key={i} scope="colgroup" colSpan={h.span * numbers.length} className={cx('rp-across', h.isTotal && 'rp-across_total')} title={across[level]?.label}>{h.label}</th>)}
            </tr>
          ))}
          {numbers.length > 1 ? <tr>{columns.map((c) => <Fragment key={c}>{numbers.map((n) => <th key={n.name} scope="col" className="rp-number">{n.label}</th>)}</Fragment>)}</tr> : null}
        </thead>
        <tbody>
          {lines.map((line, i) => (
            <tr key={i} className={line.kind === 'row' ? undefined : `rp-${line.kind}`}>
              {groupCells(line.groups, groupMenu)}
              {line.kind === 'row' ? null : <th scope="row" colSpan={Math.max(1, down.length - line.level)}>{line.kind === 'total' ? 'Total' : 'Subtotal'}</th>}
              {columns.map((c) => {
                const key = `${line.key}!${c}`;
                return numbers.map((n, x) => {
                  const words = text(key, x);
                  return <td key={`${c} ${n.name}`} className={cx('rp-number', picked === key && 'rp-picked')}>{words && show.details ? <button type="button" className="rp-cell" title="Show the records behind this number" aria-pressed={picked === key} onClick={() => setPicked(picked === key ? null : key)}>{words}</button> : words}</td>;
                });
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {show.details && result.columns.length > 0 ? (
        <section className="rp-matrix-details" aria-label="Details">
          <h3>Details <span className="rp-weak">{picked === null ? 'Press a number above to see only its records.' : `${countText(rows.length)} ${rows.length === 1 ? 'record' : 'records'}`}</span></h3>
          <PlainTable result={{ ...result, format: 'TABULAR', rows, groupsDown: [], groupsAcross: [], groupings: { down: [], across: [] }, show: { ...show, grandTotal: false, rowCounts: false } }} recordHref={recordHref} headerMenu={headerMenu} sorted={sorted} />
        </section>
      ) : null}
    </>
  );
}

function JoinedTable({ result, recordHref, headerMenu, sorted, groupMenu }: ReportTableProps) {
  const lines = useMemo(() => joinedLines(result), [result]);
  const blocks = result.blocks ?? [];
  const groups = result.groupings?.down ?? [];
  const widthOf = (b: ReportResult): number => Math.max(1, b.columns.length + placeSummaries(b).formulas.length);
  return (
    <table className="rp-table rp-joined">
      <thead>
        <tr>
          {groups.map((g) => <Head key={g.name} field={g.name} label={g.label} rowSpan={2} isGroup headerMenu={headerMenu} sorted={sorted} />)}
          {blocks.map((b, i) => <th key={b.id} scope="colgroup" colSpan={widthOf(b.result)} className={`rp-block rp-block_${i % 5}`}>{b.result.label ?? b.id}</th>)}
        </tr>
        <tr>{blocks.map((b, i) => (b.result.columns.length + placeSummaries(b.result).formulas.length === 0 ? <th key={b.id} scope="col">Record Count</th> : (
          <Fragment key={b.id}>
            {b.result.columns.map((c) => <Head key={c.name} field={c.name} label={c.label} type={c.type} block={i} headerMenu={headerMenu} sorted={sorted} />)}
            {placeSummaries(b.result).formulas.map((f) => <th key={f.info.name} scope="col" className="rp-number">{f.info.label}</th>)}
          </Fragment>
        )))}</tr>
      </thead>
      <tbody>
        {lines.map((line, i) => (
          <tr key={i} className={line.kind === 'subtotal' || line.kind === 'total' ? `rp-${line.kind}` : undefined}>
            {groups.length > 0 ? line.kind === 'total' ? <th scope="row" colSpan={groups.length}>Total</th> : groupCells(line.groups, groupMenu) : null}
            {line.blocks.map((own, n) => <JoinedCells key={n} line={own} result={blocks[n]!.result} width={widthOf(blocks[n]!.result)} href={own?.kind === 'detail' ? recordHref?.(own.recordId) ?? null : null} />)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function JoinedCells({ line, result, width, href }: { readonly line: Line | null; readonly result: ReportResult; readonly width: number; readonly href: string | null }) {
  const formulas = placeSummaries(result).formulas;
  if (!line || line.kind === 'group') return <td colSpan={width} />;
  if (line.kind === 'detail') return result.columns.length === 0 ? <td colSpan={width} /> : <>{line.cells.map((c, i) => <td key={i} className={numeric(result.columns[i]?.type ?? '')}><Value cell={c} href={i === firstText(result) ? href : null} /></td>)}{formulas.map((f) => <td key={f.info.name} />)}</>;
  const count = line.count === null ? null : <span className="rp-summary"><i>Count</i> {countText(line.count)}</span>;
  if (result.columns.length + formulas.length === 0) return <td>{count}</td>;
  return <>{line.cells.map((c, i) => <td key={i} className={numeric(result.columns[i]?.type ?? '')}>{i === 0 ? count : null}<Summary cells={c} /></td>)}{line.formulas.map((f, i) => <td key={`f${i}`} className="rp-number">{result.columns.length === 0 && i === 0 ? count : null}{f}</td>)}</>;
}
