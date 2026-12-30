import type { RecordValues, RunContext } from '../../contracts.js';
import type { ObjectModel } from '../model.js';
import type { Row } from './types.js';

/** What is filled in on the standard objects when a status or a stage changes. */
export function applyStandardBehaviour(ctx: RunContext, object: ObjectModel, row: Row): void {
  const values = row.change.record.values;
  if (object.def.name === 'Task') task(ctx, object, row, values);
  if (object.def.name === 'Opportunity') opportunity(object, row, values);
}

function set(object: ObjectModel, values: RecordValues, name: string, value: RecordValues[string]): void {
  if (object.byName.get(name.toLowerCase())?.column) values[name] = value;
}

function task(ctx: RunContext, object: ObjectModel, row: Row, values: RecordValues): void {
  const status = String(values['Status'] ?? '');
  const setting = object.byName.get('status')?.valueSettings?.[status];
  const closed = typeof setting?.['closed'] === 'boolean' ? setting['closed'] : status === 'Completed';
  const wasClosed = row.old?.['IsClosed'] === true;
  set(object, values, 'IsClosed', closed);
  if (closed && !wasClosed) set(object, values, 'CompletedDateTime', values['CompletedDateTime'] ?? ctx.now.toISOString());
  if (!closed) set(object, values, 'CompletedDateTime', null);
}

function opportunity(object: ObjectModel, row: Row, values: RecordValues): void {
  if (row.old && row.old['StageName'] === values['StageName']) return;
  const setting = object.byName.get('stagename')?.valueSettings?.[String(values['StageName'] ?? '')];
  if (!setting) return;
  set(object, values, 'IsClosed', setting['closed'] === true);
  set(object, values, 'IsWon', setting['won'] === true);
  // A probability typed in the same save stands.
  if (typeof setting['probability'] === 'number' && !('Probability' in row.given)) set(object, values, 'Probability', setting['probability']);
  if (typeof setting['forecastCategory'] === 'string') {
    set(object, values, 'ForecastCategory', setting['forecastCategory']);
    set(object, values, 'ForecastCategoryName', setting['forecastCategory']);
  }
}
