import type { BuilderDeps } from '@sales-suite/app-builder';
import { FilterError, LogicError, UnknownNameError } from '@sales-suite/platform/records';
import type { Core } from '../core/core.js';
import { listSpec, type ListViewBody } from '../lists/list-query.js';

/** A list view is asked for one record, and a report is planned: what can't be opened is not kept. */
export const tryOut = ({ platform, reports }: Pick<Core, 'platform' | 'reports'>): BuilderDeps['tryOut'] => async (ctx, { kind, name, body }) => {
  if (kind === 'report') return reports.validate(ctx, 'report', body);
  if (kind !== 'listView') return [];
  try {
    await platform.records.query(ctx, { ...listSpec(name.split('.')[0]!, body as ListViewBody, ['Id'], {}), limit: 1, withTotal: false });
    return [];
  } catch (error) {
    if (error instanceof FilterError || error instanceof LogicError || error instanceof UnknownNameError) return [{ severity: 'error', message: error.message, at: null }];
    throw error;
  }
};
