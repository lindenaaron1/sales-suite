import type { RowRule } from '../contracts.js';

/** One rule out of several: a record is there when all of them say so. */
export function allRules(...rules: readonly (RowRule | null | undefined)[]): RowRule | undefined {
  const given = rules.filter((r) => r !== null && r !== undefined);
  if (given.length < 2) return given[0];
  return (object, alias) => given.flatMap((rule) => rule(object, alias) ?? []).map((sql) => `(${sql})`).join(' AND ') || null;
}
