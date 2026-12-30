import type { FieldType } from '../contracts.js';
import { parseFormula } from './parser.js';
import type { Ast } from './types.js';

/** What a formula that is written correctly may still get wrong, in words for the person who writes it. Also runs in the browser. */

/** What the field holds: for a formula field or a summary, its result. Null when there is no such field. */
export type HintType = (path: string) => FieldType | null;

export interface HintChoice {
  /** The values of an automation are not turned back into a percent, as the result of a formula field is. */
  readonly automation?: boolean;
  /** Which summaries of its own a validation rule asks for. */
  readonly summary?: (path: string) => boolean;
}

export const POWER_HINT = '^ is worked out after * and /, and after a minus sign in front: 2*3^2 is 36. To work out the power first, put it in parentheses: 2*(3^2) is 18.';
export const PERCENT_RESULT = 'To put the result into a percent field, multiply it by 100: ({!$Record.Probability} + 0.1) * 100 turns 50% into 60%.';

export function formulaHints(source: string, type: HintType, { automation = false, summary }: HintChoice = {}): string[] {
  const { ast } = parseFormula(source);
  if (!ast) return [];
  const nodes = all(ast);
  const paths = [...new Set(nodes.flatMap((n) => (n.kind === 'field' ? [n.path] : [])))];
  const percents = paths.filter((path) => type(path) === 'percent');
  const summaries = summary ? paths.filter(summary) : [];
  return [
    ...(nodes.some(mixesPower) ? [POWER_HINT] : []),
    ...(percents.length > 0 ? [`${percents.join(', ')}: 50% counts as 0.5 in a formula, so write 0.1 for 10%.${automation ? ` ${PERCENT_RESULT}` : ''}`] : []),
    ...(summaries.length > 0 ? [`${summaries.join(', ')}: blank while a record is new, because it has no child records yet. A rule such as "${summaries[0]!} = 0" lets the new record in and holds from its next save on.`] : []),
  ];
}

/** What is most likely wrong: a power beside * or / without parentheses, and a percent field beside a number above 1. */
export function formulaSlips(source: string, type: HintType): string[] {
  const { ast } = parseFormula(source);
  if (!ast) return [];
  const nodes = all(ast);
  const slips = nodes.flatMap((node) => {
    if (node.kind !== 'binary' || !BESIDE_PERCENT.has(node.op)) return [];
    return [[node.left, node.right], [node.right, node.left]].flatMap(([a, b]) => {
      const size = numberIn(b!);
      return a!.kind === 'field' && type(a!.path) === 'percent' && size !== null && Math.abs(size) > 1
        ? [`${a!.path}: 50% counts as 0.5 in a formula, so ${size} stands for ${tidy(size * 100)}% here. Write ${tidy(size / 100)} for ${size}%.`] : [];
    });
  });
  return [...new Set([...(nodes.some(mixesPower) ? [POWER_HINT] : []), ...slips])];
}

const BESIDE_PERCENT: ReadonlySet<string> = new Set(['+', '-', '=', '<>', '<', '>', '<=', '>=']);

const tidy = (number: number): number => Number(number.toPrecision(12));

function numberIn(node: Ast): number | null {
  if (node.kind === 'number') return Number(node.value);
  const inner = node.kind === 'unary' && node.op !== 'NOT' ? numberIn(node.arg) : null;
  return inner === null ? null : node.kind === 'unary' && node.op === '-' ? -inner : inner;
}

function mixesPower(node: Ast): boolean {
  return node.kind === 'binary' && node.op === '^' && [node.left, node.right].some(joinedFirst);
}

/** A product, or a number with a minus sign, that has no parentheses of its own. `-3` alone as the exponent is what it looks like. */
function joinedFirst(node: Ast, side: number): boolean {
  if (node.kind === 'binary') return (node.op === '*' || node.op === '/') && node.start === node.left.start;
  return side === 0 && node.kind === 'unary' && node.op === '-' && node.end === node.arg.end;
}

function all(node: Ast): Ast[] {
  const inner = node.kind === 'binary' ? [node.left, node.right] : node.kind === 'unary' ? [node.arg] : node.kind === 'call' ? node.args : [];
  return [node, ...inner.flatMap(all)];
}
