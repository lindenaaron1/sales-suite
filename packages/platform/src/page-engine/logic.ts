/** Filter logic such as `1 AND (2 OR 3)`, worked out in the browser as well as on the server. */
export type Logic = { readonly number: number } | { readonly word: 'AND' | 'OR'; readonly parts: readonly Logic[] } | { readonly not: Logic };

export class LogicProblem extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LogicProblem';
  }
}

/** Every line must be used, and AND and OR may only be mixed with parentheses. */
export function parseLogic(logic: string, lines: number): Logic {
  const tokens = logic.toUpperCase().match(/\d+|AND\b|OR\b|NOT\b|[()]|\S/g) ?? [];
  const used = new Set<number>();
  let at = 0;
  const wrong = (): never => { throw new LogicProblem(`Check the filter logic "${logic}".`); };

  const joined = (): Logic => {
    const parts = [term()];
    const word = tokens[at];
    while (tokens[at] === 'AND' || tokens[at] === 'OR') {
      if (tokens[at] !== word) throw new LogicProblem('Add parentheses around the parts of the filter logic that mix AND and OR.');
      at++;
      parts.push(term());
    }
    return parts.length === 1 ? parts[0]! : { word: word as 'AND' | 'OR', parts };
  };
  const term = (): Logic => {
    const token = tokens[at++];
    if (token === 'NOT') return { not: term() };
    if (token === '(') {
      const inside = joined();
      if (tokens[at++] !== ')') wrong();
      return inside;
    }
    if (!token || !/^\d+$/.test(token)) return wrong();
    const number = Number(token);
    if (number < 1 || number > lines) throw new LogicProblem(`The filter logic uses filter ${number}, which does not exist.`);
    used.add(number);
    return { number };
  };

  const read = joined();
  if (at !== tokens.length) wrong();
  for (let n = 1; n <= lines; n++) if (!used.has(n)) throw new LogicProblem(`Filter ${n} is not used in the filter logic.`);
  return read;
}

export function holds(logic: Logic, line: (number: number) => boolean): boolean {
  if ('number' in logic) return line(logic.number);
  if ('not' in logic) return !holds(logic.not, line);
  return logic.word === 'AND' ? logic.parts.every((p) => holds(p, line)) : logic.parts.some((p) => holds(p, line));
}
