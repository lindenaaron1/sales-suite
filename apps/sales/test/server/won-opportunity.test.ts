import { expect, it } from 'vitest';
import { serverWorld } from './world.js';

it('an opportunity that is Closed Won from the start makes its follow-up task too, and one that is lost makes none', async () => {
  const world = await serverWorld();
  try {
    for (const [Name, StageName] of [['Won at once', 'Closed Won'], ['Lost at once', 'Closed Lost']] as const) {
      const { status, body } = await world.call('POST', '/records/Opportunity', { values: { Name, StageName, CloseDate: '2026-12-21' } });
      expect(status, JSON.stringify(body)).toBe(200);
    }
    await world.core.automation.idle();
    const { records } = await world.core.platform.records.query(world.core.systemContext(), { object: 'Task', fields: ['Subject', 'ActivityDate'] });
    expect(records.map((r) => r.values)).toEqual([expect.objectContaining({ Subject: 'Follow up: Won at once', ActivityDate: '2026-12-28' })]);
  } finally {
    await world.close();
  }
}, 180_000);
