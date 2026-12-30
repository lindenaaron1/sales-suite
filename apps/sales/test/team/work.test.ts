import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GiveResult, PersonRow, TurnsView } from '@sales-suite/platform/team-api';
import { bare, methodOf, send } from './ask.js';
import { proofOf, signIn, type Visitor } from './door.js';
import { noFaults, textsIn } from './hunt.js';
import { JOINED, WAITS } from './parts.js';
import { ABOUT, ACTIVE, amountOf, baitOf, mailOf, PEOPLE, readersOf, wordOf, type Who } from './people.js';
import { ROUTES } from './routes.js';
import { teamWorld, type TeamWorld } from './world.js';

/** People at work: their own records go as before, and nothing tells them about those of others, also not between the lines. */
describe.skipIf(!JOINED)(`people at work${WAITS}`, { timeout: 300_000 }, () => {
  let world: TeamWorld;
  beforeAll(async () => { world = await teamWorld(); }, 600_000);
  afterAll(() => world?.close());

  const system = () => world.server.core.systemContext('migration');
  const records = () => world.server.core.platform.records;
  const newLead = async (who: Who, more: object = {}): Promise<string> =>
    (await world.as[who].must('POST', '/records/Lead', { values: { LastName: `New ${wordOf('secret', who)}`, Company: 'New company', Status: 'New', ...more }, allowDuplicate: true })).id;
  /** One without anybody's word in it, for giving to somebody else. */
  const passedOn = (who: Who): Promise<string> => newLead(who, { LastName: 'Passed on' });
  const statusOf = async (visitor: Visitor, id: string, object = 'Lead'): Promise<number> => (await visitor.ask('GET', `/records/${object}/${id}`)).status;
  const change = (visitor: Visitor, id: string, values: object, more: object = {}) => visitor.ask('PATCH', `/records/Lead/${id}`, { values, ...more });

  describe('one\'s own and one\'s team\'s records', () => {
    it.each(['a1', 'ma', 'admin'] as const)('%s makes, changes, deletes and brings back', async (who) => {
      const me = world.as[who];
      const id = await newLead(who);
      expect((await me.must('GET', `/records/Lead/${id}`)).values.OwnerId).toBe(world.users[who]);
      expect((await change(me, id, { Title: 'Changed' })).status).toBe(200);
      await me.must('DELETE', `/records/Lead/${id}`);
      expect(await statusOf(me, id)).toBe(404);
      await me.must('POST', `/records/Lead/${id}/undelete`, {});
      expect((await me.must('GET', `/records/Lead/${id}`)).values.Title).toBe('Changed');
    });

    it('a manager changes and deletes what belongs to the team, and a rep not what belongs to the manager', async () => {
      const id = await newLead('a1');
      expect((await change(world.as.ma, id, { Title: 'By the manager' })).status).toBe(200);
      await world.as.ma.must('DELETE', `/records/Lead/${id}`);
      const theirs = await newLead('ma');
      expect((await change(world.as.a1, theirs, { Title: 'By a rep' })).status).toBe(404);
      expect((await world.as.a1.ask('DELETE', `/records/Lead/${theirs}`)).status).toBe(404);
    });

    it('the page of a record says who may change it', async () => {
      const { account } = world.targets.b2.ids;
      const access = async (who: Who) => (await world.as[who].must('GET', `/records/Account/${account}`)).access;
      expect(await access('a1')).toEqual({ edit: false, delete: false });
      for (const who of ['b2', 'mb', 'admin'] as const) expect(await access(who), who).toEqual({ edit: true, delete: true });
    });
  });

  describe('what somebody could guess from the outside', () => {
    /** Everything a1 can read, without what differs by itself. */
    const allThatIsRead = async (who: Who): Promise<ReadonlyMap<string, string>> => {
      const [visitor, me] = [world.as[who], world.targets[who]];
      const read = new Map<string, string>();
      for (const row of ROUTES) {
        const reads = methodOf(row) === 'GET' || ['POST /query', 'POST /query/groups', 'POST /reports/run', 'POST /dashboards/:name/refresh', 'POST /intelligence/:object/query', 'POST /lists/:object/:name/query', 'POST /lookup/:object/:field', 'POST /lookup/:object/:field/all'].includes(row.route);
        if (!reads || row.need === 'admin' || row.need === 'builder' || row.apart || ['GET /changes', 'GET /notices', 'GET /team/sessions'].includes(row.route)) continue;
        for (const ask of row.plain?.(me, world) ?? []) read.set(`${row.route} ${ask.path} ${JSON.stringify(ask.body ?? '')}`, bare(await send(visitor, methodOf(row), ask), world.nobody));
      }
      return read;
    };

    it('nothing that a rep reads moves when the records of the other team change: no order, no count, no sum', async () => {
      // Twice before, so that what moves by itself, such as a list of what was opened last, has come to rest.
      await allThatIsRead('a1');
      const before = await allThatIsRead('a1');
      expect(before.size).toBeGreaterThan(80);
      const { ids } = world.targets.b2;
      const save = (object: string, id: string, values: object) => records().update(system(), object, id, values as never);
      await save('Campaign', ids.campaign, { Name: `AAA first of all ${wordOf('secret', 'b2')}` });
      await save('Lead', ids.lead, { LastName: `AAA ${wordOf('secret', 'b2')}`, Company: 'AAA', Status: 'Working', Rating: 'Cold' });
      await save('Opportunity', ids.opportunity, { Amount: 5, StageName: 'Closed Won' });
      for (let i = 0; i < 3; i++) {
        const lead = (await records().create(system(), 'Lead', { LastName: `More ${wordOf('secret', 'b2')} ${i}`, Company: 'AAAA', Status: 'New', OwnerId: world.users.b2 })).id;
        await records().create(system(), 'CampaignMember', { CampaignId: ids.campaign, LeadId: lead });
        await records().create(system(), 'Opportunity', { Name: `More ${wordOf('secret', 'b2')} ${i}`, AccountId: ids.account, StageName: 'Qualification', CloseDate: '2026-12-29', Amount: 9_000_000 + i, OwnerId: world.users.b2 });
        await records().create(system(), 'Task', { Subject: `More ${wordOf('secret', 'b2')} ${i}`, WhoId: lead, ActivityDate: '2026-12-22', OwnerId: world.users.b2 });
      }
      await records().remove(system(), 'Lead', ids.spare);
      const after = await allThatIsRead('a1');
      const moved = [...before].filter(([ask, answer]) => after.get(ask) !== answer).map(([ask, answer]) => `${ask}\n  before ${answer.slice(0, 400)}\n  after  ${after.get(ask)?.slice(0, 400)}`);
      expect(moved).toEqual([]);
      // And the one who may see them does see that they moved.
      const { body } = await world.as.mb.ask('POST', '/query', { object: 'Lead', fields: ['Id'], filters: [{ field: 'Company', operator: 'equals', value: 'AAAA' }], withTotal: true });
      expect(body.total).toBe(3);
    });

    it('the sum on an account is no way to the amounts of others', async () => {
      const { account } = world.targets.mb.ids;
      const path = `/records/Account/${account}?fields=Name,All_Money__c`;
      expect((await world.as.mb.must('GET', path)).values.All_Money__c).toBe(amountOf('mb'));
      const seen = JSON.stringify(await world.as.a1.must('GET', path)).replace(/[,\s]/g, '');
      expect(seen).not.toContain(String(amountOf('mb')));
    });

    it('a value that has to be unique and is taken is refused without a word about who has it', async () => {
      const { status, bytes } = await world.as.a1.ask('POST', '/records/Lead', { values: { LastName: 'Any', Company: 'Any', Badge__c: baitOf('b2') }, allowDuplicate: true });
      const said = bytes.toString('utf8');
      expect(status).toBe(400);
      for (const word of [world.targets.b2.ids.lead, world.users.b2, ABOUT.b2.lastName, wordOf('secret', 'b2')]) expect(said).not.toContain(word);
    });

    it('a lead with the address of a closed one is saved without a warning that names it', async () => {
      const save = async (mail: string) => world.as.a1.ask('POST', '/records/Lead', { values: { LastName: 'Same mail', Company: 'Any', Email: mail } });
      const [closed, nobody] = [await save(mailOf('b2')), await save('nothing-like-it@example.com')];
      expect([closed.status, nobody.status]).toEqual([200, 200]);
      for (const { body } of [closed, nobody]) await world.as.a1.must('DELETE', `/records/Lead/${body.id}`);
      const own = await save(mailOf('a1'));
      expect(own.status, 'One of their own is still found.').toBe(400);
      expect(own.body.errors[0].code).toBe('DUPLICATES_DETECTED');
    });

    it('a lookup to something closed says that it is closed, and saving the record keeps it', async () => {
      const { opportunity } = world.targets.a1.ids;
      const read = () => world.as.a1.must('GET', `/records/Opportunity/${opportunity}?fields=Name,NextStep,CampaignId,Campaign.Name`);
      const { display } = await read();
      expect(display.CampaignId).toMatch(/can.t open/i);
      await world.as.a1.must('PATCH', `/records/Opportunity/${opportunity}`, { values: { NextStep: 'Call again' } });
      expect((await read()).values.NextStep).toBe('Call again');
      expect((await records().get(system(), 'Opportunity', opportunity))!.values['CampaignId']).toBe(world.targets.b2.ids.campaign);
    });
  });

  describe('files that are taken along', () => {
    const file = async (who: Who, source: object, more: object = {}): Promise<{ readonly status: number; readonly text: string }> => {
      const started = await world.as[who].ask('POST', '/data/exports', { source, format: 'csv', columns: 'visible', ...more });
      if (started.status !== 200) return { status: started.status, text: '' };
      await world.server.core.data.exports.finished(started.body.id);
      const { status, bytes, headers } = await world.as[who].ask('GET', `/data/exports/${started.body.id}/file`);
      return { status, text: textsIn(bytes, headers) };
    };
    const SPEC = { object: 'Lead', spec: { fields: ['LastName', 'Company', 'Email'], sort: [{ field: 'Company', direction: 'asc' }] } };

    it.each(['csv', 'xlsx'] as const)('an export (%s) holds what the person sees, all of it and no more', async (format) => {
      for (const source of [SPEC, { list: { object: 'Lead', name: 'AllOpenLeads' } }, { report: 'Every_Lead' }]) {
        const { status, text } = await file('ma', source, { format, ...('report' in source && { reportLayout: 'details' }) });
        // The name of a list that comes with the program may be another one; the others must be there.
        if (status !== 200 && 'list' in source) continue;
        expect(status, JSON.stringify(source)).toBe(200);
        for (const p of ['ma', 'a1', 'a2'] as const) expect(text, `${p} in ${JSON.stringify(source)}`).toContain(wordOf('secret', p));
      }
      noFaults(world.leaks());
    });

    it('naming a closed record, or a closed one behind a lookup, brings nothing of it', async () => {
      const { text } = await file('ma', SPEC, { ids: [world.targets.b2.ids.lead, world.targets.a1.ids.lead] });
      expect(text).toContain(wordOf('secret', 'a1'));
      const behind = await file('ma', { object: 'Opportunity', spec: { fields: ['Name', 'Campaign.Name', 'Account.All_Money__c'] } });
      expect(behind.text).toContain(wordOf('secret', 'a1'));
      noFaults(world.leaks());
    });

    it('a rep has none, and everything together is for admins', async () => {
      expect((await file('a1', SPEC)).status).toBe(403);
      for (const who of ['ma', 'a1'] as const) expect((await world.as[who].ask('POST', '/data/exports/full', {})).status, who).toBe(403);
      const { id } = await world.as.admin.must('POST', '/data/exports/full', {});
      await world.server.core.data.exports.finished(id);
      const { bytes } = await world.as.admin.ask('GET', `/data/exports/${id}/file`);
      const text = textsIn(bytes);
      for (const p of PEOPLE) expect(text, p).toContain(wordOf('secret', p));
      for (const secret of world.secrets) expect(text).not.toContain(secret);
      for (const who of ACTIVE.filter((p) => p !== 'admin')) expect((await world.as[who].ask('GET', `/data/exports/${id}/file`)).status, who).not.toBe(200);
    });

    it('is written down in the log of the team', async () => {
      const { lines } = await world.as.admin.must('GET', '/team/log?what=export');
      expect(lines.some((line: { who: { id: string } | null }) => line.who?.id === world.users.ma)).toBe(true);
    });
  });

  describe('an import', () => {
    const run = async (who: Who, plan: object, content: string) => {
      const me = world.as[who];
      const sent = await me.upload('/data/imports', 'made up.csv', content, { object: 'Lead' });
      expect(sent.status, sent.bytes.toString('utf8')).toBe(200);
      const path = `/data/imports/${sent.body.id}`;
      await me.must('PUT', `${path}/plan`, { object: 'Lead', ...plan });
      await me.must('POST', `${path}/preview`, {});
      await world.server.core.data.imports.finished(sent.body.id);
      const tried = await me.must('GET', path);
      await me.must('POST', `${path}/run`, { confirmed: (tried.needsConfirmation ?? []).map(({ name }: { name: string }) => name) });
      await world.server.core.data.imports.finished(sent.body.id);
      const done = await me.must('GET', path);
      return { tried, done, results: (await me.ask('GET', `${path}/results?which=all`)).bytes.toString('utf8') };
    };

    it('changes only what the person may change, and says "not found" of the rest as of one that never was', async () => {
      const mapping = [{ column: 'Email', field: 'Email' }, { column: 'Title', field: 'Title' }];
      const { done, results } = await run('ma', { mode: 'update', matchField: 'Email', mapping }, `Email,Title\r\n${mailOf('a1')},Imported\r\n${mailOf('b2')},Imported\r\n${mailOf('nobody')},Imported`);
      expect(done.counts.update).toBe(1);
      const lines = results.replaceAll(baitOf('nobody'), baitOf('b2')).split(/\r?\n/).filter((line) => line.includes(baitOf('b2')));
      expect(lines).toHaveLength(2);
      expect(lines[1]!.replace(/\b4\b/g, '3')).toBe(lines[0]!.replace(/\b4\b/g, '3'));
      expect((await records().get(system(), 'Lead', world.targets.b2.ids.lead))!.values['Title']).not.toBe('Imported');
      expect((await records().get(system(), 'Lead', world.targets.a1.ids.lead))!.values['Title']).toBe('Imported');
      noFaults(world.leaks());
    });

    it('doesn\'t make a second record in silence, and tells nothing, when only a closed one is like it', async () => {
      const mapping = [{ column: 'Name', field: 'LastName' }, { column: 'Company', field: 'Company' }, { column: 'Email', field: 'Email' }];
      await run('ma', { mode: 'upsert', matchField: 'Email', mapping }, `Name,Company,Email\r\nTry,Try,${mailOf('b1')}`);
      const closed = (await records().get(system(), 'Lead', world.targets.b1.ids.lead))!.values;
      expect([closed['LastName'], closed['Company']]).toEqual([expect.stringContaining(wordOf('secret', 'b1')), expect.stringContaining(wordOf('secret', 'b1'))]);
      noFaults(world.leaks());
    });
  });

  describe('giving records to somebody', () => {
    const give = (who: Who, ids: readonly string[], to: Who) => world.as[who].ask<GiveResult>('POST', '/team/give', { object: 'Lead', ids, to: world.users[to] });

    it('a manager gives what the team has: it goes from one person\'s sight into the other\'s', async () => {
      const id = await passedOn('a1');
      expect([await statusOf(world.as.a1, id), await statusOf(world.as.a2, id)]).toEqual([200, 404]);
      expect((await give('ma', [id], 'a2')).body).toMatchObject({ given: 1, refused: 0 });
      expect([await statusOf(world.as.a1, id), await statusOf(world.as.a2, id)]).toEqual([404, 200]);
    });

    it('what is closed to them stays where it is, and counts like one that never was', async () => {
      const [theirs, own] = [world.targets.b1.ids.lead, await passedOn('a1')];
      const mixed = await give('ma', [theirs, own], 'a2');
      const ghost = await give('ma', [world.nobody.ids.lead, await passedOn('a1')], 'a2');
      expect(mixed.status).toBe(200);
      expect([mixed.body.given, mixed.body.refused]).toEqual([ghost.body.given, ghost.body.refused]);
      expect((await records().get(system(), 'Lead', theirs))!.values['OwnerId']).toBe(world.users.b1);
    });

    it('a rep takes nothing for themself, in no way', async () => {
      const { account, lead } = world.targets.b2.ids;
      const me = world.users.a1;
      for (const answer of [
        await world.as.a1.ask('PATCH', `/records/Account/${account}`, { values: { OwnerId: me } }), await world.as.a1.ask('PATCH', `/records/Lead/${lead}`, { values: { OwnerId: me } }), await give('a1', [lead], 'a1'),
        await world.as.a1.ask('PATCH', '/records/Account', { updates: [{ id: account, values: { OwnerId: me } }] }), await world.as.a1.ask('POST', '/team/give', { object: 'Account', ids: [account], to: me }),
      ]) expect(answer.status).toBeLessThan(500);
      expect((await records().get(system(), 'Account', account))!.values['OwnerId']).toBe(world.users.b2);
      expect((await records().get(system(), 'Lead', lead))!.values['OwnerId']).toBe(world.users.b2);
    });

    it('nobody makes a record in the name of somebody else without the right for it', async () => {
      const { status, body } = await world.as.a1.ask('POST', '/records/Lead', { values: { LastName: 'Slipped in', Company: 'Any', OwnerId: world.users.b1 }, allowDuplicate: true });
      if (status === 200) expect(body.values.OwnerId).toBe(world.users.a1);
      else expect([400, 403]).toContain(status);
    });

    it('in turn: the next in the list gets the next one', async () => {
      await world.as.admin.must('PUT', '/team/turns/Lead', { people: [world.users.a1, world.users.a2], newOnes: false });
      const ids = [await passedOn('ma'), await passedOn('ma'), await passedOn('ma'), await passedOn('ma')];
      const { given, by } = await world.as.ma.must<GiveResult>('POST', '/team/give-in-turn', { object: 'Lead', ids });
      expect(given).toBe(4);
      expect(by.map(({ id, records: n }) => [id, n]).sort()).toEqual([[world.users.a1, 2], [world.users.a2, 2]].sort());
      expect((await world.as.admin.must<TurnsView>('GET', '/team/turns/Lead')).people).toEqual([world.users.a1, world.users.a2]);
    });
  });

  describe('two people at the same moment', () => {
    const opened = async (id: string): Promise<string> => (await world.as.a1.must('GET', `/records/Lead/${id}?fields=LastModifiedDate`)).values.LastModifiedDate;

    it('the same record: one is saved, the other hears of it and is told of which moment the record is now', async () => {
      for (let i = 0; i < 5; i++) {
        const id = await passedOn('a1');
        const lastModified = await opened(id);
        world.server.clock.now = new Date(world.server.clock.now.getTime() + 1000);
        const answers = await Promise.all([change(world.as.a1, id, { Title: 'By the rep' }, { lastModified }), change(world.as.ma, id, { Title: 'By the manager' }, { lastModified })]);
        expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
        const [won, lost] = answers[0]!.status === 200 ? answers : [answers[1]!, answers[0]!];
        const now = (await world.as.a1.must('GET', `/records/Lead/${id}`)).values.Title;
        expect(now).toBe(won!.body.values.Title);
        // What the page needs to tell the two apart: when it was changed; it then reads the record as it is now.
        expect(lost!.body.current).toBe(won!.body.values.LastModifiedDate);
      }
    });

    it('several at once: each one is the first person\'s or the second\'s, and none is lost in silence', async () => {
      const ids = [await passedOn('a1'), await passedOn('a1'), await passedOn('a1')];
      const lastModified = await Promise.all(ids.map(opened));
      world.server.clock.now = new Date(world.server.clock.now.getTime() + 1000);
      const save = (visitor: Visitor, Title: string) => visitor.must<{ results: { id: string; ok: boolean }[] }>('PATCH', '/records/Lead', { updates: ids.map((id, i) => ({ id, values: { Title }, lastModified: lastModified[i] })) });
      const [one, two] = await Promise.all([save(world.as.a1, 'One'), save(world.as.ma, 'Two')]);
      for (const [i, id] of ids.entries()) {
        expect([one.results[i]!.ok, two.results[i]!.ok].filter(Boolean), id).toHaveLength(1);
        expect((await world.as.a1.must('GET', `/records/Lead/${id}`)).values.Title).toBe(one.results[i]!.ok ? 'One' : 'Two');
      }
    });

    it('one gives it away while the other works on it: it has one owner, and nobody saves on something they no longer see', async () => {
      for (let i = 0; i < 5; i++) {
        const id = await passedOn('a1');
        const [given, saved] = await Promise.all([world.as.ma.ask('POST', '/team/give', { object: 'Lead', ids: [id], to: world.users.a2 }), change(world.as.a1, id, { Title: 'Still mine?' })]);
        expect(given.status).toBe(200);
        expect([200, 404, 409]).toContain(saved.status);
        const { values } = (await records().get(system(), 'Lead', id))!;
        expect(values['OwnerId']).toBe(given.body.given === 1 ? world.users.a2 : world.users.a1);
        expect(values['Title'] === 'Still mine?').toBe(saved.status === 200);
      }
    });

    it('two give the same record: one of the two gets it', async () => {
      const id = await passedOn('a1');
      const answers = await Promise.all([world.as.ma.ask('POST', '/team/give', { object: 'Lead', ids: [id], to: world.users.a2 }), world.as.admin.ask('POST', '/team/give', { object: 'Lead', ids: [id], to: world.users.b1 })]);
      expect(answers.map(({ status }) => status)).toEqual([200, 200]);
      expect([world.users.a2, world.users.b1]).toContain((await records().get(system(), 'Lead', id))!.values['OwnerId']);
    });

    it('two lists are given in turn at once: nobody is skipped, nobody gets two in a row', async () => {
      await world.as.admin.must('PUT', '/team/turns/Lead', { people: [world.users.a1, world.users.a2], newOnes: false });
      const [first, second] = [[await passedOn('ma'), await passedOn('ma')], [await passedOn('ma'), await passedOn('ma')]];
      await Promise.all([first, second].map((ids) => world.as.ma.must('POST', '/team/give-in-turn', { object: 'Lead', ids })));
      const owners = await Promise.all([...first, ...second].map(async (id) => (await records().get(system(), 'Lead', id))!.values['OwnerId']));
      expect(owners.filter((id) => id === world.users.a1)).toHaveLength(2);
      expect(owners.filter((id) => id === world.users.a2)).toHaveLength(2);
    });

    it('two admins switch each other off: one stays', async () => {
      const second = world.users.ma;
      await world.as.admin.must('PATCH', `/team/people/${second}`, { role: world.roles.Admin.id, ...proofOf(world.server, world.passes.admin) });
      const off = (who: 'admin' | 'ma', id: string) => world.as[who].ask('POST', `/team/people/${id}/off`, { giveTo: null });
      const answers = await Promise.all([off('admin', second), off('ma', world.users.admin)]);
      for (const { status } of answers) expect(status).toBeLessThan(500);
      expect(answers.filter(({ status }) => status === 200)).toHaveLength(1);
      const [stays, went] = answers[0]!.status === 200 ? ['admin', 'ma'] as const : ['ma', 'admin'] as const;
      const rows = await world.as[stays].must<readonly PersonRow[]>('GET', '/team/people');
      expect(rows.filter(({ role, state }) => role === world.roles.Admin.id && state === 'active').map(({ id }) => id)).toEqual([world.users[stays]]);
      // Everything as it was, for whoever comes next.
      await world.as[stays].must('POST', `/team/people/${world.users[went]}/on`, proofOf(world.server, world.passes[stays]));
      await signIn(world.server, world.as[went], world.passes[went]);
      await world.as.admin.must('PATCH', `/team/people/${second}`, { role: world.roles.Manager.id });
    });
  });

  it('the app that is not switched on for a person is not there for them, nor are its records', async () => {
    const { a1, a2 } = world.as;
    const { boat, plank } = world.targets.a2.ids;
    expect((await a1.must('GET', '/apps/own')).map(({ name }: { name: string }) => name)).toContain('Harbor');
    expect((await a2.must('GET', '/apps/own')).map(({ name }: { name: string }) => name)).not.toContain('Harbor');
    const home = async (app: string) => bare(await a2.ask('GET', `/pages/home?app=${app}`), world.nobody);
    expect(await home('Harbor'), 'Its home page says no more than that of an app that never was.').toBe(await home('Nothing_Here'));
    for (const path of ['/session?app=Harbor', `/pages/record/Boat__c/${boat}?app=Harbor`, `/records/Boat__c/${boat}`, `/records/Plank__c/${plank}`, '/lists/Boat__c', '/objects/Boat__c/describe', `/activities/${boat}`, `/files?recordId=${boat}`, `/feed/${boat}`]) {
      expect((await a2.ask('GET', path)).status, path).toBe(404);
    }
    for (const path of ['/search?q=secret', '/recent', '/session', '/feed/all']) expect(JSON.stringify(await a2.must('GET', path)), path).not.toMatch(/Boat__c|Plank__c/);
    expect((await world.as.ma.ask('GET', `/records/Boat__c/${boat}`)).status, 'Their manager has the app.').toBe(200);
    expect(readersOf('secret', 'a2').has('ma')).toBe(true);
    noFaults(world.leaks());
  });
});
