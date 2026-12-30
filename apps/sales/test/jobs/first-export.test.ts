import { afterAll, beforeAll, expect, it } from 'vitest';
import { isDue } from '../../src/jobs/jobs.js';
import { MONDAY, serverWorld, type ServerWorld } from '../server/world.js';
let world: ServerWorld;
beforeAll(async () => { world = await serverWorld(); }, 180_000);
afterAll(() => world.close());
const DAY = 86_400_000;
it('a weekly export whose day the computer was off is made up on the next day, also the very first one', async () => {
  // Switched on on Monday for Sundays. The computer is on from Monday to Friday only.
  await world.call('PUT', '/data/export-schedule', { on: true, weekday: 0 });
  const seen: string[] = [];
  for (let week = 0; week < 4; week++) for (let d = 0; d < 5; d++) {
    world.clock.now = new Date(MONDAY.getTime() + (week * 7 + d) * DAY);
    seen.push(`${week}/${d} ${await isDue(world.core, 'weekly-export')}`);
  }
  expect(seen[0]).toBe('0/0 false');
  expect(seen[5]).toBe('1/0 true');
});
