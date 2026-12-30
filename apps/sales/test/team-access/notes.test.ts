import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { teamWorld, type TeamWorld } from './world.js';

/** Notes of other people that a person reads because they see the record. */
let world: TeamWorld;

beforeAll(async () => { world = await teamWorld(); }, 180_000);
afterAll(() => world.close());

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const pictures = async (note: string): Promise<number> => Number((await world.core.db.query<{ n: string }>('SELECT count(*) AS n FROM crm_note_pictures WHERE note_id = $1', [note])).rows[0]!.n);

describe('a note that a person may only read', () => {
  it('takes no picture from them', async () => {
    const account = await world.make('Account', { Name: 'Pictured Co' }, 'b1');
    const note = await world.make('Note', { Title: 'Read by all', Body: 'Words', ParentId: account }, 'b1');
    expect((await world.as('a1').call('GET', `/notes/${note}`)).status).toBe(200);
    const refused = await world.as('a1').upload(`/notes/${note}/pictures`, 'x.png', PNG);
    expect([refused.status, JSON.stringify(refused.body)]).toEqual([403, expect.stringContaining("You can't change this note.")]);
    expect(await pictures(note)).toBe(0);
    expect((await world.as('b1').upload(`/notes/${note}/pictures`, 'x.png', PNG)).status).toBe(200);
    expect(await pictures(note)).toBe(1);
  });
});
