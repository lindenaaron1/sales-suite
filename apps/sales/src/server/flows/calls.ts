import { SaveError, type RunContext } from '@sales-suite/platform';
import type { ActionParameter, ActionResult, FlowValue, InvocableAction } from '@sales-suite/platform/automation';
import type { Core } from '../core/core.js';
import { NotAllowedError } from '../core/not-allowed.js';

export type Inputs = { readonly [input: string]: FlowValue };
export type Outputs = { readonly [output: string]: FlowValue };

/** What an action gives back that did nothing because of an import. */
export const SKIPPED = 'skipped';
export const skipped: ActionParameter = { name: SKIPPED, label: 'Skipped', type: 'boolean', description: 'True when no e-mail was written because an import, or the undo of one, set the automation off.' };

export const text = (value: FlowValue | undefined): string => (typeof value === 'string' ? value.trim() : '');

/**
 * Each call by itself: what one refuses is undone and takes its fault path, the others go on. Work that gives no outputs
 * of its own says only whether it was skipped.
 */
export const each = (core: () => Core, work: (ctx: RunContext, inputs: Inputs) => Promise<typeof SKIPPED | Outputs | void>): InvocableAction['run'] => async (ctx, calls) => {
  const results: ActionResult[] = [];
  for (const inputs of calls) {
    try {
      const done = await core().platform.records.transaction(ctx, (tx) => work(tx, inputs));
      results.push({ outputs: typeof done === 'object' ? done : { skipped: done === SKIPPED } });
    } catch (error) {
      if (!(error instanceof NotAllowedError || error instanceof SaveError)) throw error;
      results.push({ error: error.message });
    }
  }
  return results;
};
