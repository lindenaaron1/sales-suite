import type { JsonObject } from '../../engine';
import { brokenLock, parseLockPath } from '../flow';

export interface LockedPart {
  readonly path: string;
  readonly reason: string;
}

/** Why a change isn't allowed; null when it is. `before` is the automation as it was opened. */
export const lockBroken = (before: JsonObject, after: JsonObject, parts: readonly LockedPart[]): string | null => brokenLock(before, after, parts)?.reason ?? null;

/** The reason an element or a resource is locked, wholly or in part: `formulas[name=fTotal]` locks `fTotal`. */
export function lockOf(parts: readonly LockedPart[], kind: string, name: string): string | null {
  for (const part of parts) {
    const [first] = parseLockPath(part.path);
    if (first?.key === kind && (first.where === null || (first.where.key === 'name' && first.where.value === name))) return part.reason;
  }
  return null;
}

/** Whether the lock covers the whole thing, not one setting inside it. */
export const lockedWhole = (parts: readonly LockedPart[], kind: string, name: string): boolean =>
  parts.some((part) => { const steps = parseLockPath(part.path); return steps.length === 1 && steps[0]!.key === kind && (steps[0]!.where === null || steps[0]!.where.value === name); });
