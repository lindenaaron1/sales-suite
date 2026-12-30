import { expect, it } from 'vitest';
import { serverWorld } from './world.js';

it('an e-mail of an automation is written down with every address it would have gone to', async () => {
  const world = await serverWorld();
  try {
    const me = world.core.platform.context(await world.core.users.owner(world.core.db), 'automation');
    const send = world.core.automation.actions.find((a) => a.name === 'emailSimple')!;
    const inputs = { emailAddresses: 'first@example.com, second@example.com,third@example.com', emailSubject: 'To three', emailBody: 'Hello' };
    expect(await send.run(me, [inputs])).toEqual([{ outputs: { skipped: false } }]);
    expect((await world.call('GET', '/not-sent')).body.items).toMatchObject([{ to: ['first@example.com', 'second@example.com', 'third@example.com'], subject: 'To three', text: 'Hello' }]);
  } finally {
    await world.close();
  }
}, 180_000);
