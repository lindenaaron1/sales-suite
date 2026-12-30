import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NoteView } from '@sales-suite/platform/notes-api';
import { until } from '../server/world.js';
import { teamWorld, type Person, type TeamWorld } from './world.js';

/**
 * An event and a note that are marked private, and a note that is on no record: there for their owner and for the people
 * they are shared with, not for the managers above and not for whoever sees the record they are about.
 */
let world: TeamWorld;
let account: string;
const event = {} as Record<'open' | 'closed' | 'invited', string>;
const note = {} as Record<'open' | 'closed' | 'loose' | 'shared', string>;

const made = async (who: Person, object: string, values: object): Promise<string> => (await world.as(who).good<{ id: string }>('POST', `/records/${object}`, { values })).id;
const sees = async (who: Person, object: string, id: string): Promise<number> => (await world.as(who).call('GET', `/records/${object}/${id}`)).status;
const everybody = async (object: string, id: string): Promise<string> => {
  const found: string[] = [];
  for (const who of ['a1', 'a2', 'ma', 'b1', 'ada'] as const) if (await sees(who, object, id) === 200) found.push(who);
  return found.join(' ');
};

beforeAll(async () => {
  world = await teamWorld();
  // Each of them lets their own AI program read and change records.
  for (const who of ['a1', 'ma', 'b1'] as const) await world.as(who).good('PUT', '/ai', { mode: 'records' });
  // Everybody reads the account, so everybody sees what is about it.
  account = await world.make('Account', { Name: 'Tolland Works' }, 'b1');
  const at = { StartDateTime: '2027-01-11T15:00:00.000Z', EndDateTime: '2027-01-11T16:00:00.000Z', WhatId: account };
  event.open = await made('a1', 'Event', { Subject: 'Visit Tolland openly', ...at });
  event.closed = await made('a1', 'Event', { Subject: 'Quietvisit Tolland', ...at, IsPrivate: true });
  event.invited = await made('a1', 'Event', { Subject: 'Quietvisit with a guest', ...at, IsPrivate: true });
  await world.make('EventRelation', { EventId: event.invited, RelationId: world.id.b1 });
  note.open = await made('a1', 'Note', { Title: 'Tolland in the open', Body: 'Plain words', ParentId: account });
  note.closed = await made('a1', 'Note', { Title: 'Quietnote Tolland', Body: 'Whisperword one', ParentId: account, IsPrivate: true });
  note.loose = await made('a1', 'Note', { Title: 'Quietnote on nothing', Body: 'Whisperword two' });
  note.shared = await made('a1', 'Note', { Title: 'Quietnote for two', Body: 'Whisperword three', ParentId: account, IsPrivate: true });
}, 240_000);
afterAll(() => world.close());

describe('a private event', () => {
  it('is there for its owner, for the people invited to it and for an admin, and for nobody else', async () => {
    expect(await everybody('Event', event.open)).toBe('a1 a2 ma b1 ada');
    expect(await everybody('Event', event.closed)).toBe('a1 ada');
    expect(await everybody('Event', event.invited)).toBe('a1 b1 ada');
  });

  it('is answered to the manager above like an id that never was, and is changed or deleted by nobody else', async () => {
    const never = `${event.closed.slice(0, 3)}000000000000ZZZ`;
    for (const [method, tail, body] of [['GET', '', undefined], ['PATCH', '', { values: { Subject: 'Taken' } }], ['DELETE', '', undefined], ['GET', '/history', undefined]] as const) {
      const [closed, none] = [await world.as('ma').call(method, `/records/Event/${event.closed}${tail}`, body), await world.as('ma').call(method, `/records/Event/${never}${tail}`, body)];
      expect([method, tail, closed.status, JSON.stringify(closed.body)]).toEqual([method, tail, none.status, JSON.stringify(none.body).replaceAll(never, event.closed)]);
      expect(closed.status).toBeGreaterThanOrEqual(400);
    }
    // Somebody invited reads it and changes nothing of it.
    expect((await world.as('b1').call('PATCH', `/records/Event/${event.invited}`, { values: { Subject: 'Taken' } })).status).toBeGreaterThanOrEqual(400);
    expect((await world.as('a1').good<{ values: { Subject: string } }>('GET', `/records/Event/${event.invited}`)).values.Subject).toBe('Quietvisit with a guest');
  });

  it('is in no list, search, timeline, report or export of the others, and in those of its owner', async () => {
    const listed = async (who: Person): Promise<string[]> => (await world.as(who).good<{ records: { id: string }[] }>('POST', '/query', { object: 'Event', fields: ['Subject'], filters: [{ field: 'WhatId', operator: 'equals', value: account }] })).records.map((r) => r.id).sort();
    expect(await listed('a1')).toEqual([event.open, event.closed, event.invited].sort());
    expect(await listed('ma')).toEqual([event.open]);
    expect(await listed('b1')).toEqual([event.open, event.invited].sort());
    for (const who of ['ma', 'a2', 'b1'] as const) {
      expect(JSON.stringify(await world.as(who).good('GET', '/search?q=Quietvisit+Tolland')), who).not.toContain(event.closed);
      expect(JSON.stringify(await world.as(who).good('GET', `/activities/${account}`)), who).not.toContain('Quietvisit Tolland');
      expect(JSON.stringify(await world.as(who).good('GET', '/calendars/items?from=2027-01-04&to=2027-01-18')), who).not.toContain('Quietvisit Tolland');
    }
    expect(JSON.stringify(await world.as('a1').good('GET', '/search?q=Quietvisit+Tolland'))).toContain(event.closed);
    expect(JSON.stringify(await world.as('a1').good('GET', `/activities/${account}`))).toContain('Quietvisit Tolland');

    const report = { body: { name: 'Visits', format: 'Tabular', reportType: 'Event', showDetails: true, columns: [{ field: 'Subject' }] } };
    expect(JSON.stringify(await world.as('a1').good('POST', '/reports/run', report))).toContain('Quietvisit Tolland');
    const theirs = JSON.stringify(await world.as('ma').good('POST', '/reports/run', report));
    expect(theirs).toContain('Visit Tolland openly');
    expect(theirs).not.toContain('Quietvisit');

    const started = await world.as('ma').call('POST', '/data/exports', { source: { object: 'Event', spec: { fields: ['Subject'] } }, columns: ['Subject'], format: 'csv', reportLayout: 'details' });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    await until(() => world.as('ma').good('GET', `/data/exports/${started.body.id}`), (e: { status: string }) => e.status === 'done' || e.status === 'failed');
    const file = (await world.as('ma').call('GET', `/data/exports/${started.body.id}/file`)).bytes.toString('utf8');
    expect(file).toContain('Visit Tolland openly');
    expect(file).not.toContain('Quietvisit');
  });

  it('is not there for the AI program of somebody else either, and is for that of its owner', async () => {
    expect((await world.as('ma').ai('GET', `/records/Event/${event.closed}`)).status).toBe(404);
    expect(JSON.stringify((await world.as('ma').ai('POST', '/query', { object: 'Event', fields: ['Subject'] })).body)).not.toContain('Quietvisit');
    expect((await world.as('a1').ai('GET', `/records/Event/${event.closed}`)).status).toBe(200);
  });

  it('is made private, or open again, by its owner only', async () => {
    const closing = await world.as('ma').call('PATCH', `/records/Event/${event.open}`, { values: { IsPrivate: true } });
    expect([closing.status, JSON.stringify(closing.body)]).toEqual([403, expect.stringContaining('Only its owner can make this private or open it again.')]);
    expect(await sees('ma', 'Event', event.open)).toBe(200);
    await world.as('a1').good('PATCH', `/records/Event/${event.open}`, { values: { IsPrivate: true } });
    expect(await everybody('Event', event.open)).toBe('a1 ada');
    await world.as('a1').good('PATCH', `/records/Event/${event.open}`, { values: { IsPrivate: false } });
    expect(await everybody('Event', event.open)).toBe('a1 a2 ma b1 ada');
  });
});

describe('a private note', () => {
  it('is there for its writer and for an admin; one on no record is its writer\'s too', async () => {
    expect(await everybody('Note', note.open)).toBe('a1 a2 ma b1 ada');
    expect(await everybody('Note', note.closed)).toBe('a1 ada');
    expect(await everybody('Note', note.loose)).toBe('a1 ada');
    for (const who of ['ma', 'b1'] as const) {
      expect((await world.as(who).call('GET', `/notes/${note.closed}`)).status, who).toBe(404);
      const all = JSON.stringify(await world.as(who).good('GET', '/notes?list=all'));
      expect(all, who).toContain('Tolland in the open');
      expect(all, who).not.toContain('Quietnote');
      expect(JSON.stringify(await world.as(who).good('GET', '/search?q=Whisperword')), who).not.toContain('Quietnote');
      expect(JSON.stringify(await world.as(who).good('POST', '/query', { object: 'Note', fields: ['Title', 'Body'], filters: [{ field: 'ParentId', operator: 'equals', value: account }] })), who).not.toContain('Quietnote');
      expect((await world.as(who).call('GET', `/notes/${note.closed}/versions`)).status, who).toBe(404);
      expect((await world.as(who).ai('GET', `/records/Note/${note.loose}`)).status, who).toBe(404);
    }
    expect(JSON.stringify(await world.as('a1').good('GET', '/notes?list=all'))).toContain('Quietnote on nothing');
  });

  it('is shared with single people by its writer: to read, or to change its words', async () => {
    const share = (who: Person, people: readonly { id: string; mayEdit: boolean }[]) => world.as(who).call('PUT', `/notes/${note.shared}/shares`, { people });
    expect((await share('ma', [{ id: world.id.ma, mayEdit: true }])).status).toBe(404);
    const shared = await share('a1', [{ id: world.id.b1, mayEdit: false }]);
    expect(shared.status, JSON.stringify(shared.body)).toBe(200);
    expect(shared.body as NoteView).toMatchObject({ isPrivate: true, mine: true, shares: [{ id: world.id.b1, name: 'B1 Rep', mayEdit: false }] });
    expect(await everybody('Note', note.shared)).toBe('a1 b1 ada');
    expect(await world.as('b1').good<NoteView>('GET', `/notes/${note.shared}`)).toMatchObject({ title: 'Quietnote for two', mine: false, mayEdit: false });
    expect(JSON.stringify(await world.as('b1').good('GET', '/notes?list=all'))).toContain('Quietnote for two');

    // Read only: no word changes, and whoever it is shared with shares it with nobody.
    expect((await world.as('b1').call('PATCH', `/records/Note/${note.shared}`, { values: { Title: 'Taken' } })).status).toBe(403);
    expect(await share('b1', [{ id: world.id.b2, mayEdit: true }])).toMatchObject({ status: 403, body: { message: 'Only the person who wrote this note can share it.' } });
    expect((await world.as('b1').call('DELETE', `/records/Note/${note.shared}`)).status).toBe(403);

    await share('a1', [{ id: world.id.b1, mayEdit: true }]);
    expect((await world.as('b1').call('PATCH', `/records/Note/${note.shared}`, { values: { Title: 'Quietnote for two, improved' } })).status).toBe(200);
    expect((await world.as('b1').call('PATCH', `/records/Note/${note.shared}`, { values: { IsPrivate: false } })).status).toBe(403);
    expect((await world.as('b1').call('DELETE', `/records/Note/${note.shared}`)).status).toBe(403);

    // Nobody to share with who doesn't work here, and taken back it is gone for them at once.
    expect((await share('a1', [{ id: world.id.off, mayEdit: false }])).status).toBe(400);
    expect((await share('a1', [])).status).toBe(200);
    expect(await everybody('Note', note.shared)).toBe('a1 ada');
  });

  it('on no record is shared in the same way, and is the writer\'s again when it comes off its last record', async () => {
    await world.as('a1').good('PUT', `/notes/${note.loose}/shares`, { people: [{ id: world.id.a2, mayEdit: false }] });
    expect(await everybody('Note', note.loose)).toBe('a1 a2 ada');
    await world.as('a1').good('PUT', `/notes/${note.loose}/shares`, { people: [] });
    await world.as('a1').good('PUT', `/notes/${note.open}/records`, { recordIds: [] });
    expect(await everybody('Note', note.open)).toBe('a1 ada');
    await world.as('a1').good('PUT', `/notes/${note.open}/records`, { recordIds: [account] });
    expect(await everybody('Note', note.open)).toBe('a1 a2 ma b1 ada');
  });
});

describe('somebody a note is shared with, to change it', () => {
  const mine = {} as Record<'closed' | 'loose' | 'open' | 'other', string>;
  const ownerOf = async (object: string, id: string): Promise<unknown> => (await world.as('ada').good<{ values: { OwnerId: string; IsPrivate?: boolean; ParentId?: string | null } }>('GET', `/records/${object}/${id}?fields=OwnerId,IsPrivate${object === 'Note' ? ',ParentId' : ''}`)).values;
  const patch = (who: Person, id: string, values: object, how: 'call' | 'ai' = 'call') => world.as(who)[how]('PATCH', `/records/Note/${id}`, { values });
  const WORDS = 'You can change only the title and the text of a note that was shared with you.';

  beforeAll(async () => {
    await world.as('mb').good('PUT', '/ai', { mode: 'records' });
    await world.as('a2').good('PUT', '/ai', { mode: 'records' });
    mine.other = await world.make('Account', { Name: 'Tolland Annex' }, 'b1');
    mine.closed = await made('a1', 'Note', { Title: 'Quietnote for a manager', Body: 'Whisperword four', ParentId: account, IsPrivate: true });
    mine.loose = await made('a1', 'Note', { Title: 'Quietnote for a colleague', Body: 'Whisperword five' });
    mine.open = await made('a1', 'Note', { Title: 'Tolland note for a helper', Body: 'Plain words', ParentId: account });
    await world.as('a1').good('PUT', `/notes/${mine.closed}/shares`, { people: [{ id: world.id.mb, mayEdit: true }] });
    await world.as('a1').good('PUT', `/notes/${mine.loose}/shares`, { people: [{ id: world.id.a2, mayEdit: true }] });
    await world.as('a1').good('PUT', `/notes/${mine.open}/shares`, { people: [{ id: world.id.b1, mayEdit: true }] });
  }, 120_000);

  it('changes its title and its text', async () => {
    expect((await patch('mb', mine.closed, { Title: 'Quietnote for a manager, reworded', Body: 'Whisperword four, reworded' })).status).toBe(200);
    expect((await patch('a2', mine.loose, { Title: 'Quietnote for a colleague, reworded' }, 'ai')).status).toBe(200);
  });

  it('takes a private note from its writer by no way, and opens it to nobody', async () => {
    const tries = [
      await patch('mb', mine.closed, { OwnerId: world.id.mb, IsPrivate: false }),
      await patch('mb', mine.closed, { OwnerId: world.id.mb }),
      await patch('mb', mine.closed, { IsPrivate: false }),
      await patch('mb', mine.closed, { Title: 'Taken', OwnerId: world.id.b2 }),
      await patch('mb', mine.closed, { OwnerId: world.id.mb }, 'ai'),
      await patch('mb', mine.closed, { ParentId: mine.other }),
    ];
    expect(tries.map((t) => t.status)).toEqual(tries.map(() => 403));
    expect(JSON.stringify(tries[1]!.body)).toContain(WORDS);
    const many = await world.as('mb').good<{ results: { ok: boolean }[] }>('PATCH', '/records/Note', { updates: [{ id: mine.closed, values: { OwnerId: world.id.mb } }] });
    expect(many.results).toMatchObject([{ ok: false }]);
    const given = await world.as('mb').good<{ given: number; refused: number }>('POST', '/team/give', { object: 'Note', ids: [mine.closed], to: world.id.b2 });
    expect(given).toMatchObject({ given: 0, refused: 1 });
    expect(await ownerOf('Note', mine.closed)).toMatchObject({ OwnerId: world.id.a1, IsPrivate: true, ParentId: account });
    expect(await sees('a1', 'Note', mine.closed)).toBe(200);
    expect([await sees('b2', 'Note', mine.closed), await sees('ma', 'Note', mine.closed)]).toEqual([404, 404]);
    expect((await world.as('ada').good<{ values: { Title: string } }>('GET', `/records/Note/${mine.closed}`)).values.Title).toBe('Quietnote for a manager, reworded');
  });

  it('puts a note that is on no record on none: where it is stays with its writer', async () => {
    const tries = [
      await world.as('a2').call('PUT', `/notes/${mine.loose}/records`, { recordIds: [account] }),
      await patch('a2', mine.loose, { ParentId: account }),
      await patch('a2', mine.loose, { ParentId: account }, 'ai'),
      await world.as('mb').call('PUT', `/notes/${mine.closed}/records`, { recordIds: [mine.other] }),
      await world.as('mb').call('PUT', `/notes/${mine.closed}/records`, { recordIds: [] }),
    ];
    expect(tries.map((t) => t.status)).toEqual(tries.map(() => 403));
    expect(JSON.stringify(tries[0]!.body)).toContain(WORDS);
    expect(await ownerOf('Note', mine.loose)).toMatchObject({ OwnerId: world.id.a1, ParentId: null });
    expect(await everybody('Note', mine.loose)).toBe('a1 a2 ada');
    // Its writer still does.
    expect((await world.as('a1').call('PUT', `/notes/${mine.closed}/records`, { recordIds: [account] })).status).toBe(200);
  });

  it('moves no note that everybody reads either, while the people of its writer\'s side do what their role lets them', async () => {
    expect((await patch('b1', mine.open, { Body: 'Plain words, reworded' })).status).toBe(200);
    for (const values of [{ ParentId: mine.other }, { OwnerId: world.id.b1 }, { IsPrivate: true }]) expect((await patch('b1', mine.open, values)).status, JSON.stringify(values)).toBe(403);
    expect((await world.as('b1').call('PUT', `/notes/${mine.open}/records`, { recordIds: [mine.other] })).status).toBe(403);
    // The manager above the writer changes the note as any record of the team, and its box no more than anybody else.
    expect((await patch('ma', mine.open, { ParentId: mine.other })).status).toBe(200);
    expect((await patch('ma', mine.open, { ParentId: account })).status).toBe(200);
    const closing = await patch('ma', mine.open, { OwnerId: world.id.ma, IsPrivate: true });
    expect([closing.status, JSON.stringify(closing.body)]).toEqual([403, expect.stringContaining('Only its owner can make this private or open it again.')]);
    expect(await ownerOf('Note', mine.open)).toMatchObject({ OwnerId: world.id.a1, ParentId: account });
  });

  it('shares it with nobody, also once they may change it', async () => {
    const shared = await world.as('mb').call('PUT', `/notes/${mine.closed}/shares`, { people: [{ id: world.id.b2, mayEdit: true }] });
    expect(shared).toMatchObject({ status: 403, body: { message: 'Only the person who wrote this note can share it.' } });
    expect((await world.as('mb').ai('PUT', `/notes/${mine.closed}/shares`, { people: [{ id: world.id.b2, mayEdit: true }] })).status).toBeGreaterThanOrEqual(400);
    expect(await sees('b2', 'Note', mine.closed)).toBe(404);
  });

  it('does none of it through an import', async () => {
    const sent = await world.as('mb').upload('/data/imports', 'notes.csv', Buffer.from(`Id,OwnerId\r\n${mine.closed},${world.id.mb}\r\n`), { object: 'Note' });
    expect(sent.status, JSON.stringify(sent.body).slice(0, 300)).toBe(200);
    const { id } = sent.body as { id: string };
    await world.as('mb').good('PUT', `/data/imports/${id}/plan`, { object: 'Note', mode: 'update', matchField: 'Id', mapping: [{ column: 'Id', field: 'Id' }, { column: 'OwnerId', field: 'OwnerId' }] });
    await world.as('mb').good('POST', `/data/imports/${id}/preview`, {});
    await world.core.data.imports.finished(id);
    expect(await world.as('mb').good('GET', `/data/imports/${id}`)).toMatchObject({ counts: { update: 0, failed: 1 }, problems: [{ message: WORDS }] });
    await world.as('mb').call('POST', `/data/imports/${id}/run`, { confirmed: [] });
    await world.core.data.imports.finished(id);
    expect(await ownerOf('Note', mine.closed)).toMatchObject({ OwnerId: world.id.a1, IsPrivate: true });
  });

  it('does none of it through an automation with screens that they click through', async () => {
    await world.core.platform.designs.seed(world.core.systemContext('migration'), [{
      kind: 'flow' as const, name: 'Take_Note', label: 'Take note', active: true,
      body: {
        status: 'Active', processType: 'Flow', start: { connector: { targetReference: 'Ask' } },
        screens: [{ name: 'Ask', label: 'Ask', connector: { targetReference: 'Take' }, fields: [{ name: 'Said', fieldType: 'DisplayText', fieldText: 'Take it?' }] }],
        recordUpdates: [{
          name: 'Take', label: 'Take', object: 'Note', filterLogic: 'and', filters: [{ field: 'Title', operator: 'StartsWith', value: { stringValue: 'Quietnote for a manager' } }],
          inputAssignments: [{ field: 'OwnerId', value: { elementReference: '$User.Id' } }],
        }],
      },
    }], { existing: 'replace' });
    const view = await world.as('mb').good<{ runId: string; step: number }>('POST', '/flows/Take_Note/start', { recordId: null });
    await world.as('mb').call('POST', `/flows/runs/${view.runId}/next`, { step: view.step, values: {} });
    expect(await ownerOf('Note', mine.closed)).toMatchObject({ OwnerId: world.id.a1, IsPrivate: true });
  });
});

describe('a private event, and an event that everybody reads', () => {
  it('goes to nobody else by anybody but its owner, and is closed by nobody who takes it in the same save', async () => {
    const owner = async (id: string): Promise<unknown> => (await world.as('ada').good<{ values: object }>('GET', `/records/Event/${id}?fields=OwnerId,IsPrivate`)).values;
    // Somebody invited, and the manager above.
    for (const values of [{ OwnerId: world.id.b1 }, { IsPrivate: false }, { OwnerId: world.id.b1, IsPrivate: false }]) expect((await world.as('b1').call('PATCH', `/records/Event/${event.invited}`, { values })).status, JSON.stringify(values)).toBeGreaterThanOrEqual(400);
    expect(await world.as('ma').good('POST', '/team/give', { object: 'Event', ids: [event.closed, event.invited], to: world.id.a2 })).toMatchObject({ given: 0, refused: 2 });
    expect(await world.as('b1').good('POST', '/team/give', { object: 'Event', ids: [event.invited], to: world.id.b1 })).toMatchObject({ given: 0, refused: 1 });
    expect([await owner(event.closed), await owner(event.invited)]).toEqual([{ OwnerId: world.id.a1, IsPrivate: true }, { OwnerId: world.id.a1, IsPrivate: true }]);
    // An open one of the team: the manager may take it, and may not close it in the same breath.
    const closing = await world.as('ma').call('PATCH', `/records/Event/${event.open}`, { values: { OwnerId: world.id.ma, IsPrivate: true } });
    expect([closing.status, JSON.stringify(closing.body)]).toEqual([403, expect.stringContaining('Only its owner can make this private or open it again.')]);
    expect(await owner(event.open)).toMatchObject({ OwnerId: world.id.a1 });
    expect(await everybody('Event', event.open)).toBe('a1 a2 ma b1 ada');
  });
});

describe('the box "Private"', () => {
  it('says to everybody in the team who still sees the record: the admins', async () => {
    for (const [object, words] of [['Event', 'Admins see every event.'], ['Note', 'Admins see every note.']] as const) {
      const { fields } = await world.as('a1').good<{ fields: { name: string; helpText?: string }[] }>('GET', `/objects/${object}/describe`);
      expect(fields.find((f) => f.name === 'IsPrivate')?.helpText, object).toContain(words);
    }
  });
});

describe('where one person works alone', () => {
  it('there is no box "Private": the field is not on any page of theirs', async () => {
    const { fields } = await world.as('ada').good<{ fields: { name: string }[] }>('GET', '/objects/Event/describe');
    expect(fields.map((f) => f.name)).toContain('IsPrivate');
    const field = (await world.core.platform.records.describe('Event')).fields.find((f) => f.name === 'IsPrivate');
    expect(field?.access).toEqual({ owner: 'hidden' });
  });
});
