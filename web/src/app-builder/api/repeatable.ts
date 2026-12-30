import type { CrmRequest, Transport } from '../../sales/api/client';

/** The preview of an import is no question but a step: after it the import may be started again, and that start has to be sent. */
const ASKS: readonly RegExp[] = [
  /^\/query$/,
  /^\/reports\/run$/,
  /^\/dashboards\/[^/]+\/refresh$/,
  /^\/builder\/(pages\/analyze|flows\/validate|formula\/check|reports\/validate|dashboards\/preview)$/,
  /^\/builder\/fields\/[^/]+\/[^/]+\/(preview-change|delete-check)$/,
  /^\/builder\/(apps|objects)\/[^/]+\/delete-check$/,
];

/** True for a POST that only asks. A debug run counts only in rollback mode: without it, its changes stay. */
export function onlyAsks({ method, path, body }: CrmRequest): boolean {
  if (method !== 'POST') return false;
  if (path === '/builder/flows/debug') return (body as { readonly rollback?: unknown } | undefined)?.rollback === true;
  return ASKS.some((a) => a.test(path));
}

/**
 * The guard against double clicks answers a POST sent twice within seconds with the first answer. A question
 * asked again needs a fresh one, so every part of the Builder sends through this.
 */
export const askingAgain = (send: Transport): Transport => (request) => send(onlyAsks(request) ? { ...request, repeatable: true } : request);
