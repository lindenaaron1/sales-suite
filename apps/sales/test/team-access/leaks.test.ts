import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionView } from '@sales-suite/platform/api';
import { CLOSED_RECORD } from '@sales-suite/platform';
import { until } from '../server/world.js';
import { teamWorld, type Person, type TeamWorld } from './world.js';

/** Trying to get out what a person may not see, by every way there is beside opening the record itself. */
let world: TeamWorld;
let secret: string;
let own: string;
let deal: string;

const SECRET = 'Zebrawood Holdings';

beforeAll(async () => {
  world = await teamWorld();
  secret = await world.make('Lead', { LastName: 'Quillfeather', Company: SECRET, Email: 'quill@example.com', AnnualRevenue: 990000 }, 'b1');
  own = await world.make('Lead', { LastName: 'Plainfield', Company: 'Open Door Co', AnnualRevenue: 1000 }, 'a1');
  deal = await world.make('Opportunity', { Name: `${SECRET} deal`, StageName: 'Prospecting', CloseDate: '2027-01-31', Amount: 770000 }, 'b1');
}, 180_000);
afterAll(() => world.close());

const nothingOfIt = (what: unknown, where: string): void => {
  const text = JSON.stringify(what);
  for (const word of [SECRET, 'Quillfeather', 'quill@example.com', secret, deal]) expect(text, `${where} must not hold ${word}`).not.toContain(word);
};

describe('what hangs on a record that is out of reach', () => {
  it('goes with it: a task, a note, a post and a file', async () => {
    const b1 = world.as('b1');
    const task = (await b1.good('POST', '/records/Task', { values: { Subject: 'Call Quillfeather', WhoId: secret } })).id;
    const note = (await b1.good('POST', '/records/Note', { values: { Title: 'About Quillfeather', Body: '<p>Quillfeather wants more</p>', ParentId: secret } })).id;
    const post = (await b1.good('POST', `/feed/${secret}`, { html: '<p>Quillfeather called</p>' })).id;
    const file = (await b1.upload('/files', 'quillfeather.txt', Buffer.from('Quillfeather wants more'), { recordId: secret })).body;
    const a1 = world.as('a1');
    for (const [path, unknown] of [
      [`/records/Task/${task}`, `/records/Task/${task.slice(0, 3)}000000000000ZZZ`],
      [`/records/Note/${note}`, `/records/Note/${note.slice(0, 3)}000000000000ZZZ`],
      [`/notes/${note}`, `/notes/${note.slice(0, 3)}000000000000ZZZ`],
      [`/notes/${note}/versions`, `/notes/${note.slice(0, 3)}000000000000ZZZ/versions`],
      [`/notes/${note}/versions/1`, `/notes/${note.slice(0, 3)}000000000000ZZZ/versions/1`],
      [`/files/${file.id}/content`, `/files/${String(file.id).slice(0, 3)}000000000000ZZZ/content`],
      [`/files/${file.documentId}/content`, `/files/${String(file.documentId).slice(0, 3)}000000000000ZZZ/content`],
      [`/files?recordId=${secret}`, `/files?recordId=${secret.slice(0, 3)}000000000000ZZZ`],
    ] as const) {
      const [hidden, never] = [await a1.call('GET', path), await a1.call('GET', unknown)];
      expect(hidden.status, path).toBe(404);
      expect(hidden.body, path).toEqual(never.body);
    }
    expect((await a1.call('DELETE', `/files/${file.documentId}`)).status).toBe(404);
    expect((await a1.call('DELETE', `/feed/posts/${post}`)).status).toBe(404);
    expect((await a1.call('POST', `/feed/posts/${post}/comments`, { html: '<p>Me too</p>' })).status).toBe(404);
    nothingOfIt(await a1.good('GET', '/notes'), 'the notes');
    nothingOfIt(await a1.good('POST', '/query', { object: 'Task', fields: ['Subject', 'WhoId'] }), 'the tasks');
    nothingOfIt(await a1.good('GET', '/search?q=Quillfeather'), 'the search');
    nothingOfIt(await a1.good('GET', '/recent'), 'the recent records');
    // The manager above b1 has all of it, and so has the file.
    expect((await world.as('mb').call('GET', `/files/${file.id}/content`)).status).toBe(200);
    expect((await world.as('mb').good('GET', `/notes/${note}`)).id ?? note).toBeTruthy();
  });

  it('is seen by whoever sees the record it is about, though it belongs to somebody else', async () => {
    const byManager = (await world.as('ma').good('POST', '/records/Task', { values: { Subject: 'Look after Plainfield', WhoId: own } })).id;
    expect((await world.as('a1').call('GET', `/records/Task/${byManager}`)).status).toBe(200);
    expect((await world.as('a2').call('GET', `/records/Task/${byManager}`)).status).toBe(404);
    // Seeing is not changing: the task is the manager's.
    expect((await world.as('a1').call('PATCH', `/records/Task/${byManager}`, { values: { Subject: 'Mine now' } })).status).toBe(403);
  });

  it('can not be hung on a record that the person can only read', async () => {
    const account = await world.make('Account', { Name: 'Read Only Account' }, 'b1');
    const a1 = world.as('a1');
    expect((await a1.upload('/files', 'mine.txt', Buffer.from('mine'), { recordId: account })).status).toBe(403);
    // Saying something about it is open to everybody who sees it.
    expect((await a1.call('POST', `/feed/${account}`, { html: '<p>Hello</p>' })).status).toBe(200);
    expect((await a1.call('POST', '/records/Task', { values: { Subject: 'Call them', WhatId: account } })).status).toBe(200);
  });
});

describe('a lookup at a record that is out of reach', () => {
  it('shows the fixed words and no name, and saving the record leaves it as it is', async () => {
    const task = await world.make('Task', { Subject: 'Shared task', WhatId: deal }, 'a1');
    const a1 = world.as('a1');
    const seen = await a1.good('GET', `/records/Task/${task}?fields=Subject,WhatId`);
    expect(seen.display.WhatId).toBe(CLOSED_RECORD);
    expect(seen.values.WhatId).toBe(deal);
    const listed = await a1.good('POST', '/query', { object: 'Task', fields: ['Subject', 'WhatId', 'What.Name'], filters: [{ field: 'Id', operator: 'equals', value: task }] });
    expect(listed.records[0].display.WhatId).toBe(CLOSED_RECORD);
    expect(JSON.stringify(listed)).not.toContain(SECRET);
    // Not by a filter or a sort through the lookup either.
    const guessed = await a1.good('POST', '/query', { object: 'Task', fields: ['Subject'], filters: [{ field: 'What.Name', operator: 'contains', value: 'Zebrawood' }] });
    expect(guessed.records).toEqual([]);
    // A chart or a board that groups by the lookup has the same words for it.
    const { groups } = await a1.good('POST', '/query/groups', { object: 'Task', groupBy: 'WhatId', filters: [{ field: 'Id', operator: 'equals', value: task }] });
    expect(groups).toMatchObject([{ value: deal, label: CLOSED_RECORD, count: 1 }]);
    expect((await a1.call('PATCH', `/records/Task/${task}`, { values: { Subject: 'Still shared' } })).status).toBe(200);
    expect((await world.as('ada').good('GET', `/records/Task/${task}?fields=WhatId`)).values.WhatId).toBe(deal);
    const history = await a1.good('GET', `/records/Task/${task}/history`);
    expect(JSON.stringify(history)).not.toContain(SECRET);
  });

  it('gives no order by the name behind it: a sort through the lookup takes a closed record as an empty value', async () => {
    const early = await world.make('Opportunity', { Name: 'Aardvark deal', StageName: 'Prospecting', CloseDate: '2027-01-31' }, 'b1');
    const open = await world.make('Opportunity', { Name: 'Middle deal', StageName: 'Prospecting', CloseDate: '2027-01-31' }, 'a1');
    for (const [subject, what] of [['Sorted late', deal], ['Sorted early', early], ['Sorted open', open]] as const) await world.make('Task', { Subject: subject, WhatId: what }, 'a1');
    for (const direction of ['asc', 'desc'] as const) {
      const { records } = await world.as('a1').good<{ records: { values: { Subject: string } }[] }>('POST', '/query', {
        object: 'Task', fields: ['Subject'], filters: [{ field: 'Subject', operator: 'startsWith', value: 'Sorted' }], sort: [{ field: 'What.Name', direction }, { field: 'Subject', direction: 'asc' }],
      });
      const order = records.map((r) => r.values.Subject);
      // By their names the open one would stand between the two. As empty values the two stand together, in the order of their subjects.
      expect(order.filter((s) => s !== 'Sorted open'), direction).toEqual(['Sorted early', 'Sorted late']);
      expect(order.indexOf('Sorted open'), direction).not.toBe(1);
    }
  });
});

describe('counting and adding up', () => {
  const run = (who: Person, body: object) => world.as(who).good('POST', '/reports/run', { body: { name: 'Leads', reportType: 'Lead', format: 'Tabular', showDetails: true, ...body } });

  it('never takes in a record that the person does not see', async () => {
    const mine = await run('a1', { columns: [{ field: 'LastName' }, { field: 'AnnualRevenue' }] });
    expect(mine.rowCount).toBe(1);
    nothingOfIt(mine, 'the report of a1');
    const summed = await run('a1', { format: 'Summary', showGrandTotal: true, showSubTotals: true, columns: [{ field: 'LastName' }, { field: 'AnnualRevenue', aggregateTypes: ['Sum'] }], groupingsDown: [{ field: 'Company', sortOrder: 'Asc' }] });
    nothingOfIt(summed, 'the summary of a1');
    // The sum is that of their own lead alone; the admin's holds the other one too.
    expect(JSON.stringify(summed)).toContain('Open Door Co');
    expect(JSON.stringify(summed.totals)).toContain('1000');
    expect(JSON.stringify(summed.totals)).not.toContain('991000');
    const forAll = await run('ada', { format: 'Summary', showGrandTotal: true, showSubTotals: true, columns: [{ field: 'LastName' }, { field: 'AnnualRevenue', aggregateTypes: ['Sum'] }], groupingsDown: [{ field: 'Company', sortOrder: 'Asc' }] });
    expect(JSON.stringify(forAll.totals)).toContain('991000');
    expect((await run('mb', { columns: [{ field: 'LastName' }] })).rowCount).toBe(1);
    const forAdmin = JSON.stringify(await run('ada', { columns: [{ field: 'LastName' }] }));
    expect(forAdmin).toContain('Quillfeather');
    expect(forAdmin).toContain('Plainfield');
    const counted = await world.as('a1').good('POST', '/query', { object: 'Lead', fields: ['Id'], withTotal: true });
    expect(counted.records).toHaveLength(1);
    const groups = await world.as('a1').good('POST', '/query/groups', { object: 'Lead', groupBy: 'Company' });
    nothingOfIt(groups, 'the groups');
  });

  it('shows a dashboard to each person with their own figures, whoever it is set to run as', async () => {
    const name = 'Sales_Overview';
    expect((await world.as('a1').good<{ name: string }[]>('GET', '/dashboards')).map((d) => d.name)).toContain(name);
    // The dashboard is set to run as the admin, whose pipeline holds the deal of the other team.
    const [ada, a1] = [world.as('ada'), world.as('a1')];
    const design = await ada.good('GET', `/builder/designs/dashboard/${name}`);
    await ada.good('PUT', `/builder/designs/dashboard/${name}`, { label: design.label, baseVersion: design.version, body: { ...design.body, dashboardType: 'SpecifiedUser', runningUser: world.id.ada } });
    const refresh = `/dashboards/${name}/refresh`;
    const forAdmin = await ada.good('POST', refresh, {});
    expect(forAdmin.runningUser.id).toBe(world.id.ada);
    expect(JSON.stringify(forAdmin.components)).toContain('770000');
    // Asking to look as the admin changes nothing either.
    for (const view of [await a1.good('POST', refresh, {}), await a1.good('GET', `/dashboards/${name}`), await a1.good('GET', `/dashboards/${name}?viewAs=${world.id.ada}`), await a1.good('POST', refresh, { viewAs: world.id.ada })]) {
      expect(view.runningUser.id).toBe(world.id.a1);
      expect(JSON.stringify(view.components)).not.toContain('770000');
      nothingOfIt(view, 'the dashboard of a1');
    }
  });
});

describe('the recycle bin', () => {
  it('holds for each person what they could delete, and brings back nothing else', async () => {
    const gone = await world.make('Lead', { LastName: 'Binned', Company: `${SECRET} two` }, 'b1');
    await world.as('b1').good('DELETE', `/records/Lead/${gone}`);
    const forA1 = await world.as('a1').good('GET', '/recycle-bin');
    nothingOfIt(forA1, 'the bin of a1');
    expect(JSON.stringify(forA1)).not.toContain(gone);
    const [hidden, never] = [await world.as('a1').call('POST', `/records/Lead/${gone}/undelete`), await world.as('a1').call('POST', `/records/Lead/${gone.slice(0, 3)}000000000000ZZZ/undelete`)];
    expect(hidden.status).not.toBe(200);
    expect(hidden.body).toEqual(never.body);
    expect(JSON.stringify(await world.as('mb').good('GET', '/recycle-bin'))).toContain(gone);
    expect((await world.as('mb').call('POST', `/records/Lead/${gone}/undelete`)).status).toBe(200);
    await world.as('ada').good('DELETE', `/records/Lead/${gone}`);
  });
});

describe('unique values and duplicates', () => {
  it('tell nothing of a record out of reach', async () => {
    const same = { LastName: 'Quillfeather', Company: SECRET, Email: 'quill@example.com' };
    const found = await world.as('a1').good('POST', '/records/Lead/duplicates', same);
    expect(found.matches).toEqual([]);
    // Whoever sees the record is told of it.
    expect(JSON.stringify(await world.as('b1').good('POST', '/records/Lead/duplicates', same))).toContain(secret);
    const saved = await world.as('a1').call('POST', '/records/Lead', { values: { LastName: 'Quillfeather', Company: SECRET, Email: 'quill@example.com' }, allowDuplicate: true });
    nothingOfIt({ ...saved.body, id: undefined, values: undefined, display: undefined }, 'the answer to a save of the same values');
    expect(JSON.stringify(saved.body)).not.toContain(secret);
    // The person's own record with the same values goes again, so that the name stands for the hidden one alone.
    if (saved.status === 200) await world.as('a1').good('DELETE', `/records/Lead/${saved.body.id}`);
  });
});

describe('an export', () => {
  it('is for those whose role has it, holds only what they see, and is written down', async () => {
    const asked = { source: { object: 'Lead', spec: { fields: ['LastName', 'Company'] } }, format: 'csv', columns: ['LastName', 'Company'] };
    expect((await world.as('a1').call('POST', '/data/exports', asked)).status).toBe(403);
    expect((await world.as('a1').call('GET', '/data/exports')).status).toBe(403);
    expect((await world.as('a1').call('POST', '/data/exports/full')).status).toBe(403);
    expect((await world.as('ma').call('POST', '/data/exports/full')).status).toBe(403);
    await world.written();
    const started = await world.as('ma').good('POST', '/data/exports', asked);
    expect((await world.written()).map((line) => line.what)).toEqual(['export']);
    const done = await until(() => world.as('ma').good('GET', `/data/exports/${started.id}`), (e: any) => e.status === 'done' || e.status === 'failed');
    expect(done.status).toBe('done');
    const file = await world.as('ma').call('GET', `/data/exports/${started.id}/file`);
    const text = file.bytes.toString('utf8');
    expect(text).toContain('Plainfield');
    expect(text).not.toContain('Quillfeather');
    // Somebody else's export is not there, also for another manager.
    const never = `${String(started.id).slice(0, -4)}0000`;
    for (const tail of ['', '/file']) {
      const [closed, unknown] = [await world.as('mb').call('GET', `/data/exports/${started.id}${tail}`), await world.as('mb').call('GET', `/data/exports/${never}${tail}`)];
      expect(closed.status).toBe(404);
      expect(closed.body).toEqual(unknown.body);
    }
    // An admin has every export.
    expect(JSON.stringify(await world.as('ada').good('GET', '/data/exports'))).toContain(started.id);
    expect((await world.as('ada').call('GET', `/data/exports/${started.id}/file`)).status).toBe(200);
    nothingOfIt(await world.as('mb').good('GET', '/data/exports'), 'the exports of mb');
    expect(JSON.stringify(await world.as('mb').good('GET', '/data/exports'))).not.toContain(started.id);
  });

  it('of a report goes by what the report counts, also when the person changed it on the screen', async () => {
    const report = 'Open_Leads_by_Status';
    const { body } = await world.as('ma').good('GET', `/reports/${report}/design`);
    const start = (source: object) => world.as('ma').call('POST', '/data/exports', { source, columns: 'visible', format: 'csv', reportLayout: 'details' });
    for (const source of [{ report }, { report, body: { ...body, showDetails: true } }]) {
      const started = await start(source);
      expect(started.status, JSON.stringify(started.body)).toBe(200);
      const done = await until(() => world.as('ma').good('GET', `/data/exports/${started.body.id}`), (e: any) => e.status === 'done' || e.status === 'failed');
      expect(done.status).toBe('done');
      const text = (await world.as('ma').call('GET', `/data/exports/${started.body.id}/file`)).bytes.toString('utf8');
      expect(text).toContain('Open Door Co');
      nothingOfIt(text, 'the report as a file');
    }

    // A role that may take leads out but not opportunities: a report of leads that names another type on the screen stays in.
    const types = await world.core.reports.reportTypes(world.core.systemContext());
    const ofDeals = types.find((type) => type.baseObject === 'Opportunity')!.name;
    const all = { see: true, create: true, edit: true, delete: true, import: true, export: true };
    const program = { builder: false, reports: true, transfer: true };
    await world.as('ada').good('PUT', '/team/roles/manager', { objects: { Opportunity: { ...all, export: false } }, others: all, program });
    try {
      expect((await start({ report })).status).toBe(200);
      const ofType = (reportType: string): object => ({ report, body: { name: body.name, reportType, columns: [{ field: 'Name' }] } });
      const refused = await start(ofType(ofDeals));
      expect(refused.status, JSON.stringify(refused.body)).toBe(403);
      expect((await start(ofType('Opportunity'))).status).toBe(403);
      // The lead report's own columns mean nothing in the other type: no file either, and the answer says what is wrong.
      expect((await start({ report, body: { ...body, reportType: ofDeals } })).status).toBe(400);
    } finally {
      await world.as('ada').good('PUT', '/team/roles/manager', { objects: {}, others: all, program });
    }
  });
});

describe('what the screens are told', () => {
  it('is each person\'s own rights', async () => {
    const rep: SessionView = await world.as('a1').good('GET', '/session');
    expect(rep.can).toEqual({ sales: true, builder: false, importExport: false });
    expect(rep.user.permissions).toEqual(expect.arrayContaining(['reports', 'Lead.see', 'Lead.create', 'Lead.edit', 'Lead.delete']));
    for (const closed of ['users.manage', 'transfer', 'Lead.import', 'Lead.export', 'app-builder.use', 'import-export']) expect(rep.user.permissions).not.toContain(closed);
    const manager: SessionView = await world.as('ma').good('GET', '/session');
    expect(manager.can).toEqual({ sales: true, builder: false, importExport: true });
    expect(manager.user.permissions).toEqual(expect.arrayContaining(['transfer', 'Lead.import', 'Lead.export']));
    expect(manager.user.permissions).not.toContain('users.manage');
    const admin: SessionView = await world.as('ada').good('GET', '/session');
    expect(admin.can).toEqual({ sales: true, builder: true, importExport: true });
    expect(admin.user.permissions).toContain('users.manage');
  });

  it('opens nothing of the App Builder to somebody without the right', async () => {
    for (const who of ['a1', 'ma'] as const) {
      for (const [method, path] of [['GET', '/builder/designs?kind=object'], ['GET', '/builder/health'], ['POST', '/builder/objects'], ['GET', '/builder/report-types'], ['GET', '/builder/flows/runs']] as const) {
        expect((await world.as(who).call(method, path, method === 'POST' ? {} : undefined)).status, `${who} ${path}`).toBe(403);
      }
    }
  });
});

describe('an AI program', () => {
  it('works as the person whose it is, and never reaches the pages of the team', async () => {
    await world.as('ada').call('PUT', '/ai', { mode: 'records' });
    const asked = await world.as('a1').ai('POST', '/query', { object: 'Lead', fields: ['LastName', 'Company'] });
    if (asked.status === 200) nothingOfIt(asked.body, 'what the AI of a1 reads');
    expect((await world.as('a1').ai('GET', `/records/Lead/${secret}`)).status).not.toBe(200);
    for (const [method, path] of [['GET', '/team/roles'], ['GET', '/team/names'], ['POST', '/team/give'], ['PUT', '/team/sharing/Lead'], ['GET', '/team/turns/Lead']] as const) {
      expect((await world.as('ada').ai(method, path, method === 'GET' ? undefined : {})).status, path).toBe(403);
    }
  });
});
