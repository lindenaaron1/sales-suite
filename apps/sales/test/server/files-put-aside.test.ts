import { mkdtemp, readdir, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { isDue, runJob } from '../../src/jobs/jobs.js';
import { folderStorage } from '../../src/server/files/storage.js';
import { serverWorld } from './world.js';

it('leaves the files of a database that was put aside alone, and takes away those of its own', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'put-aside-'));
  // Added three days ago, while the old database was in use. The new, empty one knows nothing of it.
  const old = '11111111-1111-4111-8111-111111111111';
  await writeFile(join(folder, old), 'the contract');
  const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000);
  await utimes(join(folder, old), threeDaysAgo, threeDaysAgo);
  const world = await serverWorld();
  try {
    world.clock.now = new Date();
    const core = { ...world.core, storage: folderStorage(folder) };
    expect(await isDue(core, 'purge-bins')).toBe(true);
    expect(await runJob(core, 'purge-bins')).toBe('done');
    expect(await readdir(folder)).toEqual([old]);
    // One of this database's own time, whose record is gone, still goes after a day.
    const own = '22222222-2222-4222-8222-222222222222';
    await writeFile(join(folder, own), 'x');
    world.clock.now = new Date(Date.now() + 2 * 86_400_000);
    expect(await runJob(core, 'purge-bins')).toBe('done');
    expect(await readdir(folder)).toEqual([old]);
  } finally {
    await world.close();
  }
}, 180_000);
