import type { Json } from '../contracts.js';
import { sameJson } from './diff.js';
import type { LockedPart } from './types.js';

interface Step {
  readonly key: string;
  readonly where: { readonly key: string; readonly value: string } | null;
}

export function parseLockPath(path: string): Step[] {
  const steps: Step[] = [];
  const token = /([^.[\]]+)(?:\[([^=\]]+)=([^\]]*)\])?(?:\.|$)/y;
  while (token.lastIndex < path.length) {
    const match = token.exec(path);
    if (!match) throw new Error(`Not a path into a design: ${path}`);
    steps.push({ key: match[1]!, where: match[2] === undefined ? null : { key: match[2], value: match[3]! } });
  }
  return steps;
}

function valueAt(body: Json, steps: readonly Step[]): Json | undefined {
  let at: Json | undefined = body;
  for (const step of steps) {
    if (typeof at !== 'object' || at === null || Array.isArray(at)) return undefined;
    at = at[step.key];
    if (step.where) {
      if (!Array.isArray(at)) return undefined;
      const { key, value } = step.where;
      at = at.find((item) => typeof item === 'object' && item !== null && !Array.isArray(item) && String(item[key]) === value);
    }
  }
  return at;
}

/** The first locked part that the new body changes or leaves out. */
export function brokenLock(before: Json, after: Json, parts: readonly LockedPart[]): LockedPart | null {
  for (const part of parts) {
    const steps = parseLockPath(part.path);
    // A part that isn't there and an empty one mean the same: the editors save null for it.
    if (!sameJson(valueAt(before, steps) ?? null, valueAt(after, steps) ?? null)) return part;
  }
  return null;
}
