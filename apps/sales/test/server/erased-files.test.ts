import { expect, it } from 'vitest';
import { runJob } from '../../src/jobs/jobs.js';
import { serverWorld } from './world.js';

const DAY = 86_400_000;
const PNG = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(40, 1)]);

it('the nightly job takes away the content of erased files and pictures only, never of what is there or in the recycle bin', async () => {
  const world = await serverWorld({ leads: 1 });
  try {
    const recordId = await world.lead();
    const file = async (name: string): Promise<string> => (await world.upload('/files', name, Buffer.from(name), { recordId })).body.id;
    const picture = async (Title: string): Promise<{ readonly note: string; readonly src: string }> => {
      const note = (await world.call('POST', '/records/Note', { values: { Title, Body: '<p>x</p>' } })).body.id as string;
      return { note, src: (await world.upload(`/notes/${note}/pictures`, 'plan.png', PNG)).body.src };
    };
    const [kept, binned] = [await file('kept.txt'), await file('binned.txt')];
    const [drawn, gone] = [await picture('Drawn'), await picture('Gone')];
    const stored = async (): Promise<number> => (await world.core.storage.olderThan(new Date(8.64e15))).length;
    expect(await stored()).toBe(4);

    // The content was put there by the clock of this computer, so the program's own goes on from the later of the two.
    const start = Math.max(world.clock.now.getTime(), Date.now());
    world.clock.now = new Date(start);
    for (const path of [`/files/${binned}`, `/records/Note/${gone.note}`]) expect((await world.call('DELETE', path)).status, path).toBe(200);
    world.clock.now = new Date(start + 2 * DAY);
    expect(await runJob(world.core, 'purge-bins')).toBe('done');
    expect(await stored()).toBe(4);

    world.clock.now = new Date(start + 16 * DAY);
    expect(await runJob(world.core, 'purge-bins')).toBe('done');
    expect(await stored()).toBe(2);
    expect((await world.call('GET', `/files/${kept}/content`)).bytes.toString()).toBe('kept.txt');
    expect((await world.call('GET', drawn.src)).bytes.equals(PNG)).toBe(true);
  } finally {
    await world.close();
  }
}, 180_000);
