import { guarded } from './ai-guard.js';
import type { BuilderDeps } from './deps.js';
import type { ApiRoute } from './http/route.js';
import { designRoutes } from './routes/designs.js';
import { historyRoutes } from './routes/history.js';
import { toolRoutes } from './routes/tools.js';
import { triggerRoutes } from './routes/triggers.js';

/** These keep nothing. A new route that is missing here is only looked at once more. */
const ONLY_TELLS: ReadonlySet<string> = new Set([
  '/builder/designs/check', '/builder/apps/:app/delete-check', '/builder/objects/:object/delete-check', '/builder/fields/:object/:name/preview-change', '/builder/fields/:object/:name/delete-check',
  '/builder/formula/check', '/builder/pages/analyze', '/builder/flows/validate', '/builder/flows/debug',
]);

/** Every route below `/builder`. `apps/sales` takes them in. */
export const builderRoutes = (deps: BuilderDeps): readonly ApiRoute[] =>
  [...designRoutes(deps), ...historyRoutes(deps), ...toolRoutes(deps), ...triggerRoutes(deps)].map((route): ApiRoute =>
    (route.method === 'GET' || ONLY_TELLS.has(route.path) ? route : { ...route, run: (call) => guarded(deps, call.ctx, (ctx) => route.run({ ...call, ctx })) }));
