import type { DesignKind } from '../contracts.js';

/**
 * What saving does to the version people get:
 * - `always`: every save is live (fields, layouts, list views, reports).
 * - `onceActive`: nothing changes until the first activation; from then on every save is live (pages).
 * - `byHand`: a save never changes the active version; someone activates it (flows).
 */
export type ActivationMode = 'always' | 'onceActive' | 'byHand';

export function activationMode(kind: DesignKind): ActivationMode {
  if (kind === 'page') return 'onceActive';
  if (kind === 'flow') return 'byHand';
  return 'always';
}

export function activeAfterSave(kind: DesignKind, activeBefore: number | null, version: number, activate: boolean | undefined): number | null {
  const mode = activationMode(kind);
  if (mode === 'always' || activate === true) return version;
  if (activate === false) return activeBefore;
  return mode === 'onceActive' && activeBefore !== null ? version : activeBefore;
}
