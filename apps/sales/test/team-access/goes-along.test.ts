import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecycleBinView } from '@sales-suite/platform/api';
import { teamWorld, type Person, type TeamWorld } from './world.js';

/** What goes to the recycle bin with a record and belongs to somebody else: said before the delete, and found by its owner afterwards. */
let world: TeamWorld;

beforeAll(async () => { world = await teamWorld(); }, 180_000);
afterAll(() => world.close());

const account = (name: string, owner: Person): Promise<string> => world.make('Account', { Name: name }, owner);
const task = (subject: string, on: string, owner: Person): Promise<string> => world.make('Task', { Subject: subject, WhatId: on, Status: 'Not Started', Priority: 'Normal' }, owner);
const along = (who: Person, id: string) => world.as(who).call('GET', `/records/Account/${id}/goes-along`);
/** Said of every record that can take others along, whether somebody keeps something there or not: so it tells nothing of what the person can't see. */
const REST = 'What other people keep on it goes with it.';
const AND = ', and so does anything else that other people keep on it.';
const bin = async (who: Person): Promise<RecycleBinView['items']> => (await world.as(who).good<RecycleBinView>('GET', '/recycle-bin')).items;

describe('a record that takes things of other people to the recycle bin', () => {
  it('says how many before the delete, and names nothing of them', async () => {
    const mine = await account('Going Co', 'a1');
    await task('My own call', mine, 'a1');
    expect((await along('a1', mine)).body).toEqual({ ofOthers: 0, said: REST });
    await task('Fennimore call', mine, 'b1');
    expect((await along('a1', mine)).body).toEqual({ ofOthers: 1, said: `1 task of somebody else goes with it${AND}` });
    await task('Fennimore visit', mine, 'b2');
    await world.make('Note', { Title: 'Fennimore note', Body: 'Between us', ParentId: mine }, 'b1');
    const told = await along('a1', mine);
    expect(told.body).toEqual({ ofOthers: 3, said: `3 tasks and notes of other people go with it${AND}` });
    expect(JSON.stringify(told.body)).not.toContain('Fennimore');
    // Nothing is closed to an admin, and the manager above all of them may delete every one himself.
    expect((await along('ada', mine)).body).toEqual({ ofOthers: 0, said: null });
    // Whoever may not delete the record is told so, and a record out of sight is not there.
    expect((await along('b1', mine)).status).toBe(403);
    const hidden = await world.make('Lead', { LastName: 'Hidden', Company: 'Hidden Co' }, 'b1');
    expect((await world.as('a1').call('GET', `/records/Lead/${hidden}/goes-along`)).status).toBe(404);
    // Neither is an id that never was, for anybody.
    const never = `${mine.slice(0, 3)}000000000000ZZZ`;
    expect([(await along('a1', never)).status, (await along('ada', never)).status]).toEqual([404, 404]);
  });

  it('counts only what the person sees, and says the same of the rest whether there is any or not', async () => {
    const [bare, full] = [await account('Bare Co', 'a1'), await account('Full Co', 'a1')];
    const at = { StartDateTime: '2027-02-08T15:00:00.000Z', EndDateTime: '2027-02-08T16:00:00.000Z', WhatId: full };
    for (const subject of ['Quiet visit one', 'Quiet visit two']) await world.as('b1').good('POST', '/records/Event', { values: { Subject: subject, ...at, IsPrivate: true } });
    const quiet = await world.as('b1').good<{ id: string }>('POST', '/records/Note', { values: { Title: 'Quiet note', Body: 'Between us', ParentId: full, IsPrivate: true } });
    await world.as('b1').upload('/files', 'quiet.txt', Buffer.from('Quiet'), { recordId: quiet.id });
    // Three private things of b1 and a file on one of them: for a1 the answer is that of an account with nothing on it.
    expect((await along('a1', full)).body).toEqual({ ofOthers: 0, said: REST });
    expect((await along('a1', full)).body).toEqual((await along('a1', bare)).body);
    expect((await along('ma', full)).body).toEqual((await along('ma', bare)).body);
    // What they see and can't delete is counted, in words a person knows.
    const call = await task('Seen call', full, 'b1');
    await world.as('b1').upload('/files', 'seen.txt', Buffer.from('Seen'), { recordId: call });
    expect((await along('a1', full)).body).toEqual({ ofOthers: 2, said: `2 files and tasks of other people go with it${AND}` });
    // Nothing can hang on a note, so nothing is said of one.
    const own = await world.make('Note', { Title: 'Own note', Body: 'Mine', ParentId: bare }, 'a1');
    expect((await world.as('a1').call('GET', `/records/Note/${own}/goes-along`)).body).toEqual({ ofOthers: 0, said: null });
  });

  it('shows them in the recycle bin of their owner, with who deleted them; they come back with the record', async () => {
    const mine = await account('Leaving Co', 'a1');
    const [own, theirs] = [await task('Own call', mine, 'a1'), await task('Garrowby call', mine, 'b1')];
    await world.as('a1').good('DELETE', `/records/Account/${mine}`);

    expect((await bin('a1')).filter((i) => [mine, own, theirs].includes(i.id)).map((i) => i.id)).toEqual([mine]);
    const found = (await bin('b1')).filter((i) => [mine, own, theirs].includes(i.id));
    expect(found).toMatchObject([{ object: 'Task', id: theirs, name: 'Garrowby call', deletedBy: 'A1 Rep' }]);
    // Somebody else sees neither.
    expect((await bin('b2')).filter((i) => [mine, own, theirs].includes(i.id))).toEqual([]);

    const alone = await world.as('b1').call('POST', `/records/Task/${theirs}/undelete`);
    expect(alone.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(alone.body)).toContain('Undelete the account it belongs to first.');
    await world.as('a1').good('POST', `/records/Account/${mine}/undelete`);
    expect((await world.as('b1').call('GET', `/records/Task/${theirs}`)).status).toBe(200);
    expect((await bin('b1')).filter((i) => i.id === theirs)).toEqual([]);
  });

  it('are not listed apart for somebody who finds the record itself in the bin', async () => {
    const theirs = await account('Managed Co', 'a1');
    const call = await task('Harcastle call', theirs, 'a1');
    await world.as('ma').good('DELETE', `/records/Account/${theirs}`);
    expect((await bin('a1')).filter((i) => [theirs, call].includes(i.id)).map((i) => i.id)).toEqual([theirs]);
  });
});
