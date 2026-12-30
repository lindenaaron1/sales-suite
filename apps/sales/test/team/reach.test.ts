import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject } from '@sales-suite/platform';
import type { FlowRunView } from '@sales-suite/platform/automation';
import { teamWorld, type Person, type TeamWorld } from '../team-access/world.js';

const SECRET = 'Zebrawood Holdings';
const NEVER = '000000000000ZZZ';

/** The edges of what a person reaches: things on two records at once, one of them closed; work of the server that touches closed records; rights that end in the middle. */
describe('at the edge of what a person reaches', { timeout: 120_000 }, () => {
  let world: TeamWorld;
  /** A lead of the other team, which a1 must hear nothing about. */
  let secret: string;
  let shared: string;
  const system = () => world.core.systemContext('migration');
  const records = () => world.core.platform.records;
  const closed = (what: unknown): void => { for (const word of [SECRET, 'Quillfeather', secret]) expect(JSON.stringify(what)).not.toContain(word); };
  const leadOf = (who: Person, more: JsonObject = {}): Promise<string> => world.make('Lead', { LastName: `Lead of ${who}`, Company: 'Open Door Co', Status: 'New', ...more } as never, who);
  const ownerOf = async (object: string, id: string): Promise<unknown> => (await records().get(system(), object, id, ['OwnerId']))?.values['OwnerId'];
  const design = async (kind: string, name: string, body: JsonObject): Promise<void> => {
    const { version } = await world.as('ada').good('POST', '/builder/designs', { kind, name, label: name.replaceAll('_', ' '), body });
    await world.as('ada').good('POST', `/builder/designs/${kind}/${name}/activate`, { version });
  };
  const role = async (id: string, change: { readonly record?: object; readonly program?: object; readonly of?: string }): Promise<void> => {
    const { roles } = await world.as('ada').good('GET', '/team/roles');
    const now = roles.find((r: { id: string }) => r.id === id);
    const all = (rights: object): object => ({ ...rights, ...change.record });
    const objects = change.of === undefined ? Object.fromEntries(Object.entries(now.objects).map(([name, rights]) => [name, all(rights as object)])) : { ...now.objects, [change.of]: all(now.objects[change.of] ?? now.others) };
    await world.as('ada').good('PUT', `/team/roles/${id}`, { objects, others: change.of === undefined ? all(now.others) : now.others, program: { ...now.program, ...change.program } });
  };

  beforeAll(async () => {
    world = await teamWorld();
    secret = await world.make('Lead', { LastName: 'Quillfeather', Company: SECRET, Email: 'quill@example.com', Status: 'New' }, 'b1');
    shared = await world.make('Account', { Name: 'Shared Account' }, 'b1');
  }, 180_000);
  afterAll(() => world?.close());

  describe('a file', () => {
    it('on two records, one of them closed, is read with the open one, is not deleted, and tells nothing of the closed one', async () => {
      const mine = await leadOf('a1');
      const { body: file } = await world.as('b1').upload('/files', 'plan.txt', Buffer.from('The plan'), { recordId: secret });
      await records().create(system(), 'ContentDocumentLink', { ContentDocumentId: file.documentId, LinkedEntityId: mine, ShareType: 'V' });
      const a1 = world.as('a1');
      expect((await a1.call('GET', `/files/${file.id}/content`)).body).toBe('The plan');
      closed(await a1.good('GET', `/files?recordId=${mine}`));
      closed(await a1.good('POST', '/query', { object: 'ContentDocumentLink', fields: ['ContentDocumentId', 'LinkedEntityId'], filters: [{ field: 'ContentDocumentId', operator: 'equals', value: file.documentId }] }));
      expect((await a1.call('DELETE', `/files/${file.id}`)).status).toBe(403);
      expect((await world.as('b1').call('GET', `/files/${file.id}/content`)).status).toBe(200);
      expect((await world.as('b1').call('DELETE', `/files/${file.id}`)).status).toBe(200);
    });

    it('goes with its record when that is given away, also for whoever put it there', async () => {
      const lead = await leadOf('a1');
      const { body: file } = await world.as('a1').upload('/files', 'plan.txt', Buffer.from('The plan'), { recordId: lead });
      await world.as('a1').good('PATCH', `/records/Lead/${lead}`, { values: { OwnerId: world.id.b2 } });
      expect((await world.as('a1').call('GET', `/files/${file.id}/content`)).status).toBe(404);
      expect((await world.as('a1').call('GET', `/files/${file.documentId}/content`)).status).toBe(404);
      expect((await world.as('b2').call('GET', `/files/${file.id}/content`)).status).toBe(200);
    });

    it('on a record that somebody only reads is not theirs to delete or to add to', async () => {
      const { body: file } = await world.as('b1').upload('/files', 'plan.txt', Buffer.from('The plan'), { recordId: shared });
      expect((await world.as('a1').call('GET', `/files/${file.id}/content`)).status).toBe(200);
      expect((await world.as('a1').call('DELETE', `/files/${file.id}`)).status).toBe(403);
      expect((await world.as('a1').upload('/files', 'mine.txt', Buffer.from('x'), { recordId: shared })).status).toBe(403);
    });

    it('is not taken out of a closed record by putting it on one\'s own', async () => {
      const mine = await leadOf('a1');
      const { body: file } = await world.as('b1').upload('/files', 'plan.txt', Buffer.from('The plan'), { recordId: secret });
      const put = (id: string) => world.as('a1').call('POST', '/records/ContentDocumentLink', { values: { ContentDocumentId: id, LinkedEntityId: mine, ShareType: 'V' } });
      const [real, never] = [await put(file.documentId), await put(`${file.documentId.slice(0, 3)}${NEVER}`)];
      expect(real.status).not.toBe(200);
      expect(real.body).toEqual(never.body);
      expect((await world.as('a1').call('GET', `/files/${file.id}/content`)).status).toBe(404);
    });
  });

  it('a note on several records names only the open ones, and keeps the closed one when its records are chosen anew', async () => {
    const [one, two] = [await leadOf('a1'), await leadOf('a1')];
    const { id } = await world.as('a1').good('POST', '/records/Note', { values: { Title: 'Both', Body: '<p>Both</p>', ParentId: one } });
    await world.core.db.query('INSERT INTO crm_note_records (note_id, record_id) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING', [id, [one, secret]]);
    await records().update(system(), 'Note', id, { ParentId: null });
    closed(await world.as('a1').good('GET', `/notes/${id}`));
    closed(await world.as('a1').good('PUT', `/notes/${id}/records`, { recordIds: [two] }));
    const { rows } = await world.core.db.query<{ record_id: string }>('SELECT record_id FROM crm_note_records WHERE note_id = $1', [id]);
    expect(rows.map((r) => r.record_id).sort()).toEqual([secret, two].sort());
    const [real, never] = [await world.as('a1').call('PUT', `/notes/${id}/records`, { recordIds: [secret] }), await world.as('a1').call('PUT', `/notes/${id}/records`, { recordIds: [`${secret.slice(0, 3)}${NEVER}`] })];
    expect([real.status, real.body]).toEqual([404, never.body]);
  });

  it('a post on a record that everybody reads is deleted by its writer and an admin alone', async () => {
    const { id } = await world.as('b1').good('POST', `/feed/${shared}`, { html: '<p>For all</p>' });
    expect(JSON.stringify(await world.as('a1').good('GET', `/feed/${shared}`))).toContain('For all');
    for (const who of ['a1', 'ma'] as const) expect((await world.as(who).call('DELETE', `/feed/posts/${id}`)).status, who).toBe(403);
    expect((await world.as('b1').call('DELETE', `/feed/posts/${id}`)).status).toBe(200);
  });

  it('the recycle bin ends where the person\'s own things end: "more" is not said because of others', async () => {
    const mine = [await leadOf('a2'), await leadOf('a2')];
    const others = await Promise.all([1, 2, 3].map(() => leadOf('b1', { LastName: 'Quillfeather Two' })));
    for (const id of mine) await world.as('a2').good('DELETE', `/records/Lead/${id}`);
    for (const id of others) await world.as('b1').good('DELETE', `/records/Lead/${id}`);
    const bin = await world.as('a2').good('GET', '/recycle-bin?show=2');
    expect(bin.items.map((i: { id: string }) => i.id).sort()).toEqual([...mine].sort());
    expect(bin.hasMore).toBe(false);
    expect((await world.as('a2').good('GET', '/recycle-bin?show=1')).hasMore).toBe(true);
    closed(bin);
  });

  describe('lists', () => {
    const list = (shared: boolean, label = 'Mine') => ({ label, name: 'Same_Name', shared, body: { filterScope: 'Everything', columns: ['LastName'], filters: [], booleanFilter: null } });

    it('that are private stay unknown: no change of one is told, and a taken name says nothing of whose it is', async () => {
      const { version } = await world.as('a1').good('GET', '/changes');
      await world.as('b1').good('POST', '/lists/Lead', { ...list(false, SECRET) });
      const heard = await world.as('a1').good('GET', `/changes?since=${version}`);
      expect(heard.designs).toEqual([]);
      const taken = await world.as('a1').call('POST', '/lists/Lead', list(false));
      expect(taken).toMatchObject({ status: 400, body: { message: 'The API name "Same_Name" is taken. Choose another one.' } });
      closed(taken.body);
      expect((await world.as('a1').call('GET', '/lists/Lead')).body.lists.map((l: { name: string }) => l.name)).not.toContain('Same_Name');
    });

    it('that are for everybody are made, changed and deleted by nobody who may not build', async () => {
      await world.as('ada').good('POST', '/lists/Lead', { ...list(true), name: 'For_All' });
      for (const who of ['a1', 'ma'] as const) {
        const me = world.as(who);
        expect((await me.call('POST', '/lists/Lead', { ...list(true), name: `By_${who}` })).status).toBe(403);
        expect((await me.call('PUT', '/lists/Lead/For_All', list(false, 'Taken'))).status).toBe(403);
        expect((await me.call('DELETE', '/lists/Lead/For_All')).status).toBe(403);
      }
      const { name } = await world.as('a1').good('POST', '/lists/Lead', { ...list(false), name: 'Own_List' });
      expect(name).toBe('Lead.Own_List');
      expect((await world.as('a1').call('PUT', '/lists/Lead/Own_List', list(true))).status).toBe(403);
      expect((await world.as('a1').call('DELETE', '/lists/Lead/Own_List')).status).toBe(200);
    });
  });

  it('a draft of a page is shown to nobody who may not build', async () => {
    const [page] = (await world.as('ada').good('GET', '/builder/designs?kind=page')).designs ?? [];
    const name = String(page?.name ?? 'Account_Record_Page');
    for (const path of [`/pages/home?preview=${name}`, `/pages/app/${name}?preview=${name}`, `/pages/record/Lead/${await leadOf('a1')}?preview=${name}`]) {
      expect((await world.as('ada').call('GET', path)).status, path).toBe(200);
      expect((await world.as('a1').call('GET', path)).status, path).toBe(403);
    }
    // Whoever builds sees the draft, but no record that is closed to them.
    await role('rep', { program: { builder: true } });
    try {
      expect((await world.as('a1').call('GET', `/pages/record/Lead/${await leadOf('a1')}?preview=${name}`)).status).toBe(200);
      expect((await world.as('a1').call('GET', `/pages/record/Lead/${secret}?preview=${name}`)).status).toBe(404);
    } finally {
      await role('rep', { program: { builder: false } });
    }
  });

  describe('rights that a role has not', () => {
    const NONE = { see: false, create: false, edit: false, delete: false, import: false, export: false };
    it('an object it doesn\'t see has no report type', async () => {
      await role('rep', { of: 'Opportunity', record: NONE });
      try {
        for (const type of ['Opportunity', 'Account$Opportunity.AccountId']) expect((await world.as('a1').call('GET', `/report-types/${type}`)).status, type).toBeGreaterThanOrEqual(400);
      } finally {
        await role('rep', { of: 'Opportunity', record: { see: true, create: true, edit: true, delete: true } });
      }
    });

    it('an object it doesn\'t see gives no row to a report, whatever the report is called or holds', async () => {
      await role('rep', { of: 'Opportunity', record: NONE });
      try {
        const a1 = world.as('a1');
        await world.make('Opportunity', { Name: `Deal ${SECRET}`, StageName: 'Prospecting', CloseDate: '2027-01-31', Amount: 5 }, 'a1');
        for (const body of [{ reportType: 'Opportunity', columns: [{ field: 'Name' }] }, { reportType: 'Account$Opportunity.AccountId', columns: [{ field: 'Name' }, { field: 'Opportunity$Name' }] }]) {
          const run = await a1.call('POST', '/reports/run', { body: { name: 'x', format: 'Tabular', scope: 'organization', showDetails: true, ...body } });
          closed(run.body);
          expect(run.status === 200 ? run.body.rows.filter((row: { cells: { value: unknown }[] }) => row.cells.some(({ value }) => String(value).startsWith('Deal'))) : [], JSON.stringify(run.body)).toEqual([]);
        }
        const crossed = await a1.call('POST', '/reports/run', { body: { name: 'x', reportType: 'AccountList', format: 'Tabular', scope: 'organization', showDetails: true, columns: [{ field: 'Name' }], crossFilters: [{ operation: 'with', primaryTableColumn: 'Id', relatedTable: 'Opportunity', relatedTableJoinColumn: 'AccountId' }] } });
        expect(crossed.status === 200 ? crossed.body.rowCount : 0).toBe(0);
      } finally {
        await role('rep', { of: 'Opportunity', record: { see: true, create: true, edit: true, delete: true } });
      }
    });

    it('nobody looks at a dashboard as somebody else', async () => {
      const cell = { columnIndex: 0, rowIndex: 0, colSpan: 4, rowSpan: 4, dashboardComponent: { name: 'Leads', title: 'Leads', componentType: 'Metric', report: 'Open_Leads_by_Status', chartSummary: { aggregate: 'RowCount' } } };
      await design('dashboard', 'Everything', { title: 'Everything', dashboardType: 'MyTeamUser', runningUser: world.me, gridColumns: 12, dashboardGridComponents: [cell] });
      const own = JSON.stringify((await world.as('a1').good('POST', '/dashboards/Everything/refresh', {})).widgets ?? null);
      for (const who of [world.me, world.id.b1]) {
        const tried = await world.as('a1').call('POST', '/dashboards/Everything/refresh', { viewAs: who });
        if (tried.status === 200) expect(JSON.stringify(tried.body.widgets ?? null)).toBe(own);
        else expect(tried.status).toBeLessThan(500);
      }
    });

    it('a file that was exported is not given out any more once the right to export is gone', async () => {
      await role('rep', { record: { export: true, import: true } });
      const { id } = await world.as('a1').good('POST', '/data/exports', { source: { object: 'Lead', spec: { object: 'Lead' } }, format: 'csv', columns: 'all' });
      await world.core.data.exports.finished(id);
      const file = await world.as('a1').call('GET', `/data/exports/${id}/file`);
      expect(file.status).toBe(200);
      closed(file.bytes.toString('utf8'));
      expect((await world.as('a2').call('GET', `/data/exports/${id}/file`)).status).toBe(404);
      await role('rep', { record: { export: false } });
      expect((await world.as('a1').call('GET', `/data/exports/${id}/file`)).status).toBe(403);
    });

    it('an import makes no new records without the right to make them, none in the name of others, and no link to a file', async () => {
      await role('rep', { record: { import: true, create: false } });
      try {
        const run = async (text: string, mapping: readonly object[], object = 'Lead') => {
          const sent = await world.as('a1').upload('/data/imports', 'x.csv', Buffer.from(text), { object });
          if (sent.status !== 200) return [sent.status];
          const plan = await world.as('a1').call('PUT', `/data/imports/${sent.body.id}/plan`, { object, mode: 'insert', mapping });
          if (plan.status !== 200) return [plan.status];
          await world.as('a1').call('POST', `/data/imports/${sent.body.id}/preview`, {});
          await world.core.data.imports.finished(sent.body.id);
          const ran = await world.as('a1').call('POST', `/data/imports/${sent.body.id}/run`, {});
          await world.core.data.imports.finished(sent.body.id);
          return [ran.status, (await world.as('a1').call('GET', `/data/imports/${sent.body.id}`)).body];
        };
        const names = [{ column: 'Last Name', field: 'LastName' }, { column: 'Company', field: 'Company' }];
        const found = async (name: string) => (await records().query(system(), { object: 'Lead', fields: ['OwnerId'], filters: [{ field: 'LastName', operator: 'equals', value: name }] })).records;
        await run('Last Name,Company\r\nWithout right,New', names);
        expect(await found('Without right')).toEqual([]);
        await role('rep', { record: { create: true } });
        await run('Last Name,Company\r\nWith right,New', names);
        expect((await found('With right')).map((r) => r.values['OwnerId'])).toEqual([world.id.a1]);
        await run(`Last Name,Company,Owner\r\nFor another,New,${world.id.b1}`, [...names, { column: 'Owner', field: 'OwnerId' }]);
        expect((await found('For another')).filter((r) => r.values['OwnerId'] !== world.id.a1)).toEqual([]);
        const { body: file } = await world.as('b1').upload('/files', 'plan.txt', Buffer.from('The plan'), { recordId: secret });
        await run(`Document,Record\r\n${file.documentId},${await leadOf('a1')}`, [{ column: 'Document', field: 'ContentDocumentId' }, { column: 'Record', field: 'LinkedEntityId' }], 'ContentDocumentLink');
        expect((await world.as('a1').call('GET', `/files/${file.id}/content`)).status).toBe(404);
      } finally {
        await role('rep', { record: { import: false, create: true } });
      }
    });
  });

  describe('an account with things of others on it', () => {
    it('is deleted by its owner without a word about them', async () => {
      const account = await world.make('Account', { Name: 'Going away' }, 'a1');
      await world.make('Contact', { LastName: 'Quillfeather', AccountId: account }, 'b1');
      await world.make('Opportunity', { Name: `Deal ${SECRET}`, StageName: 'Prospecting', CloseDate: '2027-01-31', AccountId: account }, 'b1');
      expect((await world.as('a2').call('DELETE', `/records/Account/${account}`)).status).toBe(403);
      const gone = await world.as('a1').call('DELETE', `/records/Account/${account}`);
      expect(gone.status).toBe(200);
      closed(gone.body);
      const bin = await world.as('a1').good('GET', '/recycle-bin');
      expect(JSON.stringify(bin)).not.toContain(SECRET);
    });

    it('takes in a converted lead only of somebody who may change it, and is not changed by that', async () => {
      const before = await records().get(system(), 'Account', shared);
      const plain = (values: JsonObject | undefined) => { const { SystemModstamp: _m, LastModifiedDate: _d, LastModifiedById: _b, LastActivityDate: _a, ...rest } = values ?? {}; return rest; };
      const unchanged = async (): Promise<void> => expect(plain((await records().get(system(), 'Account', shared))?.values as JsonObject)).toEqual(plain(before?.values as JsonObject));
      const into = { account: { id: shared }, contact: { create: {} }, opportunity: null };

      // a1 only reads the account: nothing of theirs is put on it.
      const lead = await leadOf('a1', { Phone: '(555) 555-0123' });
      const task = await world.make('Task', { Subject: `Call ${SECRET}`, WhoId: lead }, 'b1');
      const refused = await world.as('a1').call('POST', `/leads/${lead}/convert`, into);
      expect(refused.status, JSON.stringify(refused.body)).toBe(403);
      closed(refused.body);
      expect((await records().get(system(), 'Lead', lead, ['IsConverted']))?.values['IsConverted']).toBe(false);
      await unchanged();
      expect(await ownerOf('Task', task)).toBe(world.id.b1);

      // Its owner converts a lead into it, with a task of somebody else on the lead.
      const own = await leadOf('b1', { Phone: '(555) 555-0124' });
      const other = await world.make('Task', { Subject: 'Call back', WhoId: own }, 'a1');
      const converted = await world.as('b1').call('POST', `/leads/${own}/convert`, into);
      expect(converted.status, JSON.stringify(converted.body)).toBe(200);
      await unchanged();
      expect(await ownerOf('Task', other)).toBe(world.id.a1);
    });

    it('a lead is not converted for somebody else without the right to give records away', async () => {
      const lead = await leadOf('a1');
      const convert = (ownerId: string) => world.as('a1').call('POST', `/leads/${lead}/convert`, { account: { create: {} }, contact: { create: {} }, opportunity: null, ownerId });
      expect((await convert(world.id.off)).status).toBe(404);
      const tried = await convert(world.id.b1);
      expect(tried.status).toBeGreaterThanOrEqual(400);
      expect((await world.as('a1').good('GET', `/records/Lead/${lead}`)).values).toMatchObject({ OwnerId: world.id.a1, IsConverted: false });
      expect((await records().query(system(), { object: 'Contact', fields: ['Id'], filters: [{ field: 'LastName', operator: 'equals', value: 'Lead of a1' }, { field: 'OwnerId', operator: 'equals', value: world.id.b1 }] })).records).toEqual([]);
    });
  });

  it('two new records at the same moment go to two people in turn', async () => {
    await world.as('ada').good('PUT', '/team/turns/Lead', { people: [world.id.a1, world.id.a2], newOnes: true });
    try {
      const made = await Promise.all(Array.from({ length: 6 }, (_, i) => world.as('ma').good('POST', '/records/Lead', { values: { LastName: `Turn ${i}`, Company: `Turning ${i}` } })));
      const owners = await Promise.all(made.map(({ id }) => ownerOf('Lead', id)));
      expect([owners.filter((o) => o === world.id.a1).length, owners.filter((o) => o === world.id.a2).length]).toEqual([3, 3]);
    } finally {
      await world.as('ada').good('PUT', '/team/turns/Lead', { people: [], newOnes: false });
    }
  });

  describe('an automation', () => {
    const text = (stringValue: string) => ({ stringValue });
    const start = { object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'Update', filterLogic: 'and', filters: [{ field: 'City', operator: 'EqualTo', value: text('Automation') }] };
    const update = (id: string, field: string, value: JsonObject) => ({ recordUpdates: [{ name: 'Mark', label: 'Mark', object: 'Lead', filterLogic: 'and', filters: [{ field: 'Id', operator: 'EqualTo', value: text(id) }], inputAssignments: [{ field, value }] }] });

    it('that a save sets off changes a closed record as the server, and the answer says nothing of it', async () => {
      await design('flow', 'Marks_Closed', { processType: 'AutoLaunchedFlow', status: 'Active', start: { ...start, connector: { targetReference: 'Mark' } }, ...update(secret, 'Title', text('Marked')) });
      const mine = await leadOf('a1');
      const saved = await world.as('a1').call('PATCH', `/records/Lead/${mine}`, { values: { City: 'Automation' } });
      expect(saved.status).toBe(200);
      closed(saved.body);
      await world.core.automation.idle();
      expect((await records().get(system(), 'Lead', secret, ['Title']))?.values['Title']).toBe('Marked');
      await world.as('ada').good('POST', '/builder/designs/flow/Marks_Closed/activate', { version: null });
    });

    it('that fails on a closed record says so without a word of the record', async () => {
      await design('flow', 'Spoils_Closed', { processType: 'AutoLaunchedFlow', status: 'Active', start: { ...start, connector: { targetReference: 'Mark' } }, ...update(secret, 'LastName', text('')) });
      const mine = await leadOf('a1');
      const saved = await world.as('a1').call('PATCH', `/records/Lead/${mine}`, { values: { City: 'Automation' } });
      closed(saved.body);
      expect(saved.status).toBeLessThan(500);
      await world.core.automation.idle();
      closed(await world.as('a1').good('GET', '/notices'));
      expect((await records().get(system(), 'Lead', secret, ['LastName']))?.values['LastName']).toBe('Quillfeather');
      await world.as('ada').good('POST', '/builder/designs/flow/Spoils_Closed/activate', { version: null });
    });

    it('with a screen offers only what the person reaches: in a list of choices, in a count, in a text', async () => {
      await design('flow', 'Picks', {
        processType: 'Flow', status: 'Active', start: { connector: { targetReference: 'Find' } },
        variables: [{ name: 'howMany', dataType: 'Number', scale: 0, isInput: false }],
        recordLookups: [{ name: 'Find', label: 'Find', object: 'Lead', getFirstRecordOnly: false, storeOutputAutomatically: true, connector: { targetReference: 'Count' } }],
        assignments: [{ name: 'Count', label: 'Count', assignmentItems: [{ assignToReference: 'howMany', operator: 'AssignCount', value: { elementReference: 'Find' } }], connector: { targetReference: 'Ask' } }],
        dynamicChoiceSets: [{ name: 'Leads', dataType: 'String', object: 'Lead', displayField: 'Company', valueField: 'Id' }],
        screens: [{ name: 'Ask', label: 'Ask', fields: [{ name: 'Said', fieldType: 'DisplayText', fieldText: 'There are {!howMany}.' }, { name: 'Pick', fieldText: 'Pick', fieldType: 'DropdownBox', dataType: 'String', choiceReferences: ['Leads'] }] }],
      });
      for (const who of ['a1', 'b1'] as const) {
        const view: FlowRunView = await world.as(who).good('POST', '/flows/Picks/start', { recordId: null });
        const { total } = await world.as(who).good('POST', '/query', { object: 'Lead', fields: ['Id'], limit: 1, withTotal: true });
        expect(JSON.stringify(view), who).toContain(`There are ${total}.`);
        expect(view.choices['Pick'], who).toHaveLength(total);
        if (who === 'a1') closed(view);
        else expect(JSON.stringify(view)).toContain(SECRET);
      }
    });
  });
});
