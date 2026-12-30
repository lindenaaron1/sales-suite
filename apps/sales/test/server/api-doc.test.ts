import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { refusalForAi } from '../../src/server/http/ai-routes.js';
import { allRoutes } from '../../src/server/routes/index.js';
import { serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => { world = await serverWorld(); }, 180_000);
afterAll(() => world.close());

it('docs/API.md names every address once, and says rightly what an AI program may use', async () => {
  const text = await readFile(new URL('../../../../docs/API.md', import.meta.url), 'utf8');
  const lines = [...text.matchAll(/^\| (GET|POST|PUT|PATCH|DELETE) \| `(\/[^`]+)` \| (.+) \| (.*?) ?\|$/gm)].filter(([, , path]) => !path!.startsWith('/a') || /^\/(ai|apps|actions|activities|actionable|address)/.test(path!));
  const said = lines.map(([, method, path, , ai]) => `${method} ${path}: ${ai!.trim() || 'never'}`).sort();
  const routes = allRoutes(world.core, null).map((route) => `${route.method} ${route.path}: ${refusalForAi(route, 'build') === null ? 'Build' : refusalForAi(route, 'records') === null ? 'Records' : 'never'}`).sort();
  expect(said).toEqual(routes);
});
