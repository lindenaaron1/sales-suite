/** Filter logic such as `1 AND (2 OR NOT 3)`. */
export class LogicError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LogicError';
  }
}

/** Puts each filter's SQL in the place of its number. Every filter must be used. */
export function applyLogic(logic: string | null | undefined, conditions: readonly string[]): string {
  if (conditions.length === 0) return 'true';
  if (!logic || logic.trim() === '') return conditions.map((c) => `(${c})`).join(' AND ');

  const tokens: readonly string[] = logic.toUpperCase().match(/\d+|AND\b|OR\b|NOT\b|[()]|\S/g) ?? [];
  const hasNot = tokens.includes('NOT');
  const used = new Set<number>();
  let at = 0;
  const fail = (): never => { throw new LogicError(`Check the filter logic "${logic}".`); };

  const joined = (): string => {
    const parts = [term()];
    const word = tokens[at];
    while (tokens[at] === 'AND' || tokens[at] === 'OR') {
      if (tokens[at] !== word) throw new LogicError('Add parentheses around the parts of the filter logic that mix AND and OR.');
      at++;
      parts.push(term());
    }
    return parts.join(` ${word} `);
  };
  const term = (): string => {
    const token = tokens[at++];
    if (token === 'NOT') return `NOT ${term()}`;
    if (token === '(') {
      const inside = joined();
      if (tokens[at++] !== ')') fail();
      return `(${inside})`;
    }
    if (!token || !/^\d+$/.test(token)) return fail();
    const number = Number(token);
    const condition = conditions[number - 1];
    if (condition === undefined) throw new LogicError(`The filter logic uses filter ${number}, which does not exist.`);
    used.add(number);
    // NOT must turn "unknown" (a blank value) into true, so each condition is made plain true or false first.
    return hasNot ? `COALESCE((${condition}), false)` : `(${condition})`;
  };

  const sql = joined();
  if (at !== tokens.length) fail();
  conditions.forEach((_, i) => {
    if (!used.has(i + 1)) throw new LogicError(`Filter ${i + 1} is not used in the filter logic.`);
  });
  return sql;
}
