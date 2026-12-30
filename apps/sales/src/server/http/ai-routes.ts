import type { AiMode } from '@sales-suite/platform/api';
import type { SalesRoute } from './route.js';

/**
 * What an AI program may use. A route that is not in a list here is closed to it, also one that is added later.
 * None of the routes for building gives a record, a name or a value of one: designs, checks, counts and the history of designs.
 */
const BUILD: ReadonlySet<string> = new Set([
  'GET /ai', 'GET /ai/names', 'GET /ai/names/:object', 'GET /ai/plan', 'PUT /ai/plan', 'GET /apps/own', 'GET /changes', 'GET /address-lists', 'GET /objects/:object/describe', 'GET /objects/:object/layout', 'GET /report-types/:name',
  'GET /builder/designs', 'POST /builder/designs', 'POST /builder/designs/check', 'GET /builder/designs/:kind/:name', 'PUT /builder/designs/:kind/:name', 'DELETE /builder/designs/:kind/:name',
  'POST /builder/designs/:kind/:name/activate', 'POST /builder/designs/:kind/:name/clone', 'POST /builder/designs/:kind/:name/rename',
  'POST /builder/designs/:kind/:name/restore', 'GET /builder/designs/:kind/:name/versions',
  'POST /builder/apps/:app/delete-check', 'POST /builder/apps/:app/delete', 'GET /builder/uses', 'POST /builder/uses/take-out', 'GET /builder/history', 'POST /builder/history/:id/restore',
  'GET /builder/bin', 'POST /builder/bin/:id/restore', 'POST /builder/objects', 'POST /builder/objects/:object/delete-check', 'POST /builder/fields/:object', 'POST /builder/fields/:object/:name/delete-check',
  'POST /builder/formula/check', 'GET /builder/formula/functions', 'POST /builder/pages/analyze', 'GET /builder/flows/actions', 'POST /builder/flows/validate', 'POST /builder/flows/debug',
  'GET /builder/flows/triggers', 'PUT /builder/flows/triggers', 'GET /builder/report-types', 'GET /builder/report-types/:name', 'POST /builder/reports/validate',
]);

const RECORDS: ReadonlySet<string> = new Set([
  'GET /search', 'POST /query', 'POST /query/groups', 'POST /records/:object', 'GET /records/:object/:id', 'PATCH /records/:object/:id', 'GET /records/:object/:id/history',
  'POST /records/:object/duplicates', 'GET /reports', 'GET /reports/:name', 'GET /reports/:name/design', 'POST /reports/run',
]);

const WHERE = 'The person changes this in Sales Suite under Settings, AI connection.';

/**
 * What is the person's own to do at a page: moving the switch, and reading and answering what waits for their yes. A program that does
 * not say it is a page is refused. This keeps nobody out who wants in: a program on this computer can send the same headers. It only
 * makes sure that nothing moves the switch or says yes by accident.
 */
const OF_THE_PAGE: ReadonlySet<string> = new Set(['PUT /ai', 'GET /ai/asks', 'POST /ai/asks']);
export const NOT_THE_PAGE = 'Only a page of Sales Suite does this: Settings, AI connection moves the switch, and the bell asks for a yes.';

/** A browser names its page with every request that changes something. When a page only reads, it says that it asks its own site. */
export function lacksThePage({ method, path }: Pick<SalesRoute, 'method' | 'path'>, headers: Readonly<Record<string, string | readonly string[] | undefined>>): boolean {
  return OF_THE_PAGE.has(`${method} ${path}`) && headers['origin'] === undefined && !(method === 'GET' && headers['sec-fetch-site'] === 'same-origin');
}

/** Null when an AI program may use the route in this position, otherwise what it is told. */
export function refusalForAi({ method, path }: Pick<SalesRoute, 'method' | 'path'>, mode: AiMode): string | null {
  const route = `${method} ${path}`;
  if (mode === 'off') return `The AI connection is switched off. ${WHERE}`;
  if (BUILD.has(route)) return null;
  if (RECORDS.has(route)) return mode === 'records' ? null : `The AI connection is set to "Build only", so an AI program gets no records. ${WHERE}`;
  return 'An AI program can\'t do this. The person does it in Sales Suite.';
}
