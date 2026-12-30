/** Condition logic of automations: `and`, `or`, or numbers as in `1 AND (2 OR 3)`. */

export class ConditionLogicError extends Error {}

type LogicNode = { readonly at: number } | { readonly not: LogicNode } | { readonly op: 'AND' | 'OR'; readonly parts: readonly LogicNode[] };

const parsed = new Map<string, LogicNode>();

export function parseLogic(logic: string): LogicNode {
  const known = parsed.get(logic);
  if (known) return known;
  const tokens = logic.toUpperCase().match(/\d+|AND\b|OR\b|NOT\b|[()]|\S/g) ?? [];
  let at = 0;
  const fail = (): never => { throw new ConditionLogicError(`The condition logic "${logic}" isn't valid.`); };
  const term = (): LogicNode => {
    const token = tokens[at++];
    if (token === 'NOT') return { not: term() };
    if (token === '(') {
      const inside = joined();
      return tokens[at++] === ')' ? inside : fail();
    }
    return token && /^\d+$/.test(token) ? { at: Number(token) } : fail();
  };
  const joined = (): LogicNode => {
    const parts = [term()];
    const op = tokens[at];
    while (tokens[at] === 'AND' || tokens[at] === 'OR') {
      if (tokens[at] !== op) fail();
      at += 1;
      parts.push(term());
    }
    return parts.length === 1 ? parts[0]! : { op: op as 'AND' | 'OR', parts };
  };
  const node = joined();
  if (at !== tokens.length) fail();
  if (parsed.size > 1000) parsed.clear();
  parsed.set(logic, node);
  return node;
}

export function logicNumbers(node: LogicNode): number[] {
  if ('at' in node) return [node.at];
  return 'not' in node ? logicNumbers(node.not) : node.parts.flatMap(logicNumbers);
}

/** Works the logic out, asking for as few conditions as possible. No conditions means true. */
export function holds(logic: string | null | undefined, count: number, test: (index: number) => boolean): boolean {
  if (count === 0) return true;
  const plain = (logic ?? 'and').trim().toLowerCase();
  const all = Array.from({ length: count }, (_, i) => i);
  if (plain === '' || plain === 'and') return all.every(test);
  if (plain === 'or') return all.some(test);
  const evaluate = (node: LogicNode): boolean => {
    if ('at' in node) {
      if (node.at < 1 || node.at > count) throw new ConditionLogicError(`The condition logic "${logic}" uses condition ${node.at}, which doesn't exist.`);
      return test(node.at - 1);
    }
    if ('not' in node) return !evaluate(node.not);
    return node.op === 'AND' ? node.parts.every(evaluate) : node.parts.some(evaluate);
  };
  return evaluate(parseLogic(logic!));
}

/** The same logic for a record query, which knows only numbers. */
export function queryLogic(logic: string | null | undefined, count: number): string | null {
  const plain = (logic ?? 'and').trim().toLowerCase();
  if (count < 2 || plain === '' || plain === 'and') return null;
  return plain === 'or' ? Array.from({ length: count }, (_, i) => i + 1).join(' OR ') : logic!;
}
