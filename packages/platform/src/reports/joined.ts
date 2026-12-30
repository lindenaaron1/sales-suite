/** Joined reports: up to five blocks, each a report of its own, side by side under the same groups. */
import type { DesignProblem, ReportResult } from '../api.js';
import type { FieldValue } from '../contracts.js';
import type { ReportBody } from './body.js';
import { drawChart, type ChartNumber } from './chart.js';
import { ReportError, type Problems } from './errors.js';
import type { Grouping } from './groupings.js';
import { ROW_COUNT } from './measures.js';
import { DESIGN_LIMITS, type ReportPlan, type ShownValue } from './plan.js';
import { chartNumber, collect, columnInfo, groupTree, numbersOf, resultOf, shownInfo, type Collected, type RunOptions } from './run.js';
import { SummaryFormula, type MeasureFinder } from './summary-formulas.js';
import { Totals, type GroupNode } from './totals.js';

export interface JoinedPlan {
  readonly body: ReportBody;
  readonly blocks: readonly { readonly id: string; readonly plan: ReportPlan }[];
  /** Formulas over several blocks: `B1#RowCount / B2#RowCount`. */
  readonly formulas: readonly SummaryFormula[];
  readonly chart: { readonly groupings: readonly Grouping[]; readonly numbers: readonly { readonly block: string; readonly value: ShownValue }[] } | null;
}

export type BlockPlanner = (body: ReportBody, path: string) => ReportPlan | null;

export function planJoined(body: ReportBody, planBlock: BlockPlanner, problems: Problems): JoinedPlan {
  if (body.blocks.length === 0) problems.error('block', 'A joined report needs at least one block.');
  if (body.blocks.length > DESIGN_LIMITS.blocks) problems.error('block', `A joined report can have at most ${DESIGN_LIMITS.blocks} blocks; this one has ${body.blocks.length}.`);
  const depth = body.down.length;
  const madeIn = (own: ReportBody) => [...own.buckets, ...own.rowFormulas];
  const isNamed = (field: string) => ({ name }: { readonly name: string }): boolean => name.toLowerCase() === field.toLowerCase();
  const blocks = body.blocks.flatMap(({ id, body: own }, i) => {
    // A bucket or a formula of another block: its label says more than "there is no column BucketField_Size".
    const foreign = (own.down.length > 0 ? [] : [...body.down, ...body.across]).flatMap(({ field }) => {
      const made = madeIn(own).some(isNamed(field)) ? undefined : body.blocks.flatMap((b) => madeIn(b.body)).find(isNamed(field));
      return made ? [made.label] : [];
    });
    if (foreign.length > 0) {
      problems.error(`block[${i}].groupingsDown`, `The block "${own.label}" has no field "${foreign[0]}" to group by. Take that group off first.`);
      return [];
    }
    const whole: ReportBody = {
      ...own, joined: false, reportType: own.reportType || body.reportType, down: own.down.length > 0 ? own.down : body.down, across: own.across.length > 0 ? own.across : body.across,
      show: { ...own.show, details: own.show.details && body.show.details },
    };
    const plan = planBlock(whole, `block[${i}].`);
    if (plan && plan.down.length !== depth && depth > 0) problems.error(`block[${i}].groupingsDown`, `The block "${own.label}" must be grouped like the whole report.`);
    return plan ? [{ id, plan }] : [];
  });
  if (new Set(blocks.map((b) => b.id.toLowerCase())).size < blocks.length) problems.error('block', 'Two blocks have the same id.');

  const blockOf = (id: string) => blocks.find((b) => b.id.toLowerCase() === id.toLowerCase()) ?? null;
  const find: MeasureFinder = (block, column, aggregate) => (block === null ? null : blockOf(block)?.plan.find(null, column, aggregate) ?? null);
  const [down, across] = [blocks[0]?.plan.down ?? [], blocks[0]?.plan.across ?? []];
  const formulas = body.summaryFormulas.flatMap((item, i) => {
    const made = problems.try(`aggregates[${i}]`, () => {
      if (/GROUPVAL\s*\(/i.test(item.formula)) throw new ReportError('INVALID', `"${item.label}" is over several blocks, where PARENTGROUPVAL and PREVGROUPVAL can't be used.`);
      return new SummaryFormula(item, find, down, across);
    });
    return made ? [made] : [];
  });
  const chart = body.chart && problems.try('chart', () => {
    const groupings = down.slice(0, 1);
    if (groupings.length === 0) throw new ReportError('INVALID', 'Group the report first: a chart shows one bar, slice or point for each group.');
    const numbers = body.chart!.summaries.map(({ column, aggregate }) => {
      const [, block, name] = /^(?:(\w+)#)?(.*)$/.exec(column ?? '')!;
      const at = block ? blockOf(block) : blocks[0] ?? null;
      const value = at?.plan.find(null, name === '' || name === 'RowCount' ? null : name!, name === 'RowCount' ? 'RowCount' : aggregate);
      if (!at || !value) throw new ReportError('INVALID', `The chart shows "${column}", which is not in a block of the report.`);
      return { block: at.id, value };
    });
    return { groupings, numbers: numbers.length > 0 ? numbers : blocks.map((b) => ({ block: b.id, value: ROW_COUNT })) };
  });
  return { body, blocks, formulas, chart };
}

const valuesOf = (node: GroupNode): FieldValue[] => [...(node.parent ? valuesOf(node.parent) : []), node.value];

/** The groups of all blocks together. Every block's own groups get the keys of the whole. */
function merge(blocks: readonly Collected[]): Totals {
  const whole = new Totals(blocks[0]?.plan.down ?? [], blocks[0]?.plan.across ?? []);
  for (const axis of ['down', 'across'] as const) {
    for (const { totals } of blocks) {
      for (const node of totals.all(axis)) if (!whole.find(axis, valuesOf(node))) whole.addGroup(axis, valuesOf(node), node.label, node.sort, node.written);
    }
  }
  // The whole has no numbers of its own: the first block's order counts.
  whole.arrange(blocks[0]?.totals);
  for (const { totals } of blocks) {
    for (const axis of ['down', 'across'] as const) for (const node of totals.all(axis)) node.key = whole.find(axis, valuesOf(node))!.key;
  }
  return whole;
}

export interface JoinedRunOptions extends RunOptions {
  /** The chart is a dashboard's widget. */
  readonly onDashboard?: boolean;
}

export async function runJoined({ body, blocks, formulas, chart }: JoinedPlan, name: string, options: JoinedRunOptions, problems: readonly DesignProblem[]): Promise<ReportResult> {
  const collected: Collected[] = [];
  for (const { plan } of blocks) collected.push(await collect(plan, { ...options, details: options.details && plan.body.show.details }));
  const whole = merge(collected);
  const totalsOf = (block: string | null): Totals | null => collected[blocks.findIndex((b) => b.id.toLowerCase() === block?.toLowerCase())]?.totals ?? null;
  const exists = (down: GroupNode | null, across: GroupNode | null): boolean => collected.some((c) => c.totals.cell(down, across) !== null);
  const numbers = chart?.numbers.map(({ block, value }): ChartNumber => {
    const number = chartNumber(value, totalsOf(block)!);
    const { label } = blocks.find((b) => b.id === block)!.plan.body;
    return blocks.length > 1 ? { ...number, label: `${label} ${number.label}` } : number;
  });
  const first = blocks[0]?.plan;
  return {
    name, label: body.label, format: 'JOINED', columns: [], groupsDown: groupTree(whole.down), groupsAcross: groupTree(whole.across), totals: numbersOf(formulas, whole, totalsOf, exists),
    rows: [], rowCount: collected.reduce((sum, c) => sum + c.totals.rowCount, 0), moreRows: collected.some((c) => c.more), ranAt: first?.fields.ctx.now.toISOString() ?? '',
    summaries: formulas.map(shownInfo), groupings: { down: first?.down.map((g) => columnInfo(g.field)) ?? [], across: first?.across.map((g) => columnInfo(g.field)) ?? [] },
    show: { ...body.show, details: options.details }, blocks: collected.map((c, i) => ({ id: blocks[i]!.id, result: resultOf(c, blocks[i]!.id, null, []) })), problems,
    chart: numbers ? drawChart({ item: body.chart!, groupings: chart!.groupings, totals: whole, numbers, onDashboard: options.onDashboard ?? false, ...(options.onDashboard && { report: name }) }) : null,
  };
}
