/** Decides which shared parts of compiled formulas are written in place and which are worked out once, before the rest. */
import { MAX_STEPS } from './limits.js';
import { errorAt, messages } from './messages.js';
import { FormulaCompileError } from './types.js';

export interface Column {
  readonly name: string;
  readonly sql: string;
}

/** One `LATERAL` step: columns that need only the record and the steps before. */
export interface Step {
  readonly alias: string;
  readonly columns: readonly Column[];
}

export interface Layout {
  readonly roots: readonly string[];
  readonly steps: readonly Step[];
}

/** Repeating something this short costs less than another step. */
const REPEAT_UP_TO = 60;

export function layOut(
  roots: readonly string[], shared: readonly { readonly text: string; readonly length: number }[], alias: string,
): Layout {
  // The newest shared part is looked at first: a part only refers to older ones, so its uses are all known by then.
  const texts = [...roots];
  const kept: { index: number; slot: number }[] = [];
  for (let index = shared.length - 1; index >= 0; index -= 1) {
    const mark = `\0${index}\0`;
    const uses = texts.reduce((sum, text) => sum + text.split(mark).length - 1, 0);
    if (uses === 0) continue;
    const { text, length } = shared[index]!;
    if (uses === 1 || length <= REPEAT_UP_TO) {
      for (let i = 0; i < texts.length; i += 1) texts[i] = texts[i]!.replaceAll(mark, () => text);
    } else {
      kept.push({ index, slot: texts.length });
      texts.push(text);
    }
  }
  kept.reverse();

  const levels = new Map<number, number>();
  const columns: Column[][] = [];
  const names = new Map<number, string>();
  const named = (text: string): string => text.replace(/\0(\d+)\0/g, (_, index: string) => names.get(Number(index))!);
  for (const { index, slot } of kept) {
    const used = [...texts[slot]!.matchAll(/\0(\d+)\0/g)].map((m) => levels.get(Number(m[1]))!);
    const level = used.length ? Math.max(...used) + 1 : 0;
    levels.set(index, level);
    const step = (columns[level] ??= []);
    const name = `c${step.length + 1}`;
    step.push({ name, sql: named(texts[slot]!) });
    names.set(index, `${alias}${level + 1}.${name}`);
  }
  if (columns.length > MAX_STEPS) throw new FormulaCompileError([errorAt('', messages.tooComplex(), 0, 0)]);
  return {
    roots: texts.slice(0, roots.length).map(named),
    steps: columns.map((step, level) => ({ alias: `${alias}${level + 1}`, columns: step })),
  };
}

/**
 * The steps as SQL to put after the FROM clause. `OFFSET 0` keeps PostgreSQL from copying each step back into every place
 * that uses it, which is what makes long nested formulas slow to plan and to run.
 */
export function stepsToSql(steps: readonly Step[]): string {
  return steps.map((step) => ` CROSS JOIN LATERAL ${stepToSql(step)}`).join('');
}

export function stepToSql(step: Step): string {
  return `(SELECT ${step.columns.map((c) => `${c.sql} AS ${c.name}`).join(', ')} OFFSET 0) ${step.alias}`;
}
