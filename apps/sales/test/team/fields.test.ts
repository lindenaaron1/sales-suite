import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject } from '@sales-suite/platform';
import type { Answer } from '../server/world.js';
import { teamWorld, type As, type TeamWorld } from '../team-access/world.js';
import { textsIn } from './hunt.js';

const WORD = 'hush-hush-value';
const AMOUNT = 73_515_321;
const BOSS = 'Account behind the closed field';

/** What somebody could ask with the name of a field. */
const ASKS: Readonly<Record<string, (field: string, lead: string) => readonly [method: string, path: string, body?: unknown]>> = {
  'a column': (field) => ['POST', '/query', { object: 'Lead', fields: ['LastName', field] }],
  'a filter for the value': (field) => ['POST', '/query', { object: 'Lead', fields: ['LastName'], filters: [{ field, operator: 'equals', value: WORD }], withTotal: true }],
  'a filter for part of it': (field) => ['POST', '/query', { object: 'Lead', fields: ['LastName'], filters: [{ field, operator: 'contains', value: 'hush' }], withTotal: true }],
  'a filter for something in it': (field) => ['POST', '/query', { object: 'Lead', fields: ['LastName'], filters: [{ field, operator: 'notEqual', value: '' }], withTotal: true }],
  'an order': (field) => ['POST', '/query', { object: 'Lead', fields: ['LastName'], sort: [{ field, direction: 'desc' }] }],
  groups: (field) => ['POST', '/query/groups', { object: 'Lead', groupBy: field }],
  'groups with a sum': (field) => ['POST', '/query/groups', { object: 'Lead', groupBy: 'Status', sumOf: field }],
  'a report with the column': (field) => ['POST', '/reports/run', { body: { name: 'Mine', reportType: 'LeadList', format: 'Tabular', scope: 'organization', showDetails: true, columns: [{ field: 'LastName' }, { field }] } }],
  'a report with a sum': (field) => ['POST', '/reports/run', { body: { name: 'Mine', reportType: 'LeadList', format: 'Summary', scope: 'organization', showDetails: true, columns: [{ field: 'LastName' }, { field, aggregateTypes: ['Sum'] }], groupingsDown: [{ field: 'Status', sortOrder: 'Asc' }] } }],
  'a report with the group': (field) => ['POST', '/reports/run', { body: { name: 'Mine', reportType: 'LeadList', format: 'Summary', scope: 'organization', showDetails: true, columns: [{ field: 'LastName' }], groupingsDown: [{ field, sortOrder: 'Asc' }] } }],
  'a report with the filter': (field) => ['POST', '/reports/run', { body: { name: 'Mine', reportType: 'LeadList', format: 'Tabular', scope: 'organization', showDetails: true, columns: [{ field: 'LastName' }], filter: { criteriaItems: [{ column: field, operator: 'contains', value: 'hush' }] } } }],
  'a list with the column': (field) => ['POST', '/lists/Lead', { label: 'Mine', name: 'Mine', shared: false, body: { filterScope: 'Everything', columns: ['LastName', field], filters: [], booleanFilter: null } }],
  'a list with the filter': (field) => ['POST', '/lists/Lead', { label: 'Mine', name: 'Mine', shared: false, body: { filterScope: 'Everything', columns: ['LastName'], filters: [{ field, operation: 'contains', value: 'hush' }], booleanFilter: null } }],
  'its lookup box': (field) => ['GET', `/lookup/Lead/${field}?q=Account`],
  'a value for it': (field, lead) => ['PATCH', `/records/Lead/${lead}`, { values: { [field]: 'Taken' } }],
  'a value for a new record': (field) => ['POST', '/records/Lead', { values: { LastName: 'With it', Company: 'New', Status: 'New', [field]: 'Taken' } }],
};

/** Here the person hears that the field is not for them, instead of that there is none. Its value and its label are told by neither. */
const SAID = new Set(['a report with the column', 'a report with a sum', 'a list with the column']);

/** Fields that are hidden from a role: for the people of that role there are no such fields, on their own records neither. */
describe('a field that is hidden from a role', { timeout: 120_000 }, () => {
  let world: TeamWorld;
  let rep: As;
  let lead: string;
  let account: string;
  const HIDDEN = ['Hush__c', 'Hush_Money__c', 'Boss__c'] as const;

  beforeAll(async () => {
    world = await teamWorld();
    const ada = world.as('ada');
    const field = (of: string, name: string, body: JsonObject) => ada.good('POST', `/builder/fields/${of}`, { name, label: name.replace('__c', '').replaceAll('_', ' '), body: { ...body, access: { rep: 'hidden' } } });
    await field('Lead', 'Hush__c', { type: 'Text', length: 80, trackHistory: true });
    await field('Lead', 'Hush_Money__c', { type: 'Currency', precision: 18, scale: 2 });
    await field('Lead', 'Boss__c', { type: 'Lookup', referenceTo: ['Account'], relationshipName: 'Bossed_Leads' });
    account = await world.make('Account', { Name: BOSS, Phone: '(555) 555-0144' }, 'ada');
    lead = await world.make('Lead', { LastName: 'With a secret', Company: 'Plain Company', Status: 'New' }, 'a1');
    await world.make('Lead', { LastName: 'Without one', Company: 'Plain Company', Status: 'New' }, 'a1');
    // By a person, so that it stands in the history.
    await world.as('ma').good('PATCH', `/records/Lead/${lead}`, { values: { Hush__c: WORD, Hush_Money__c: AMOUNT, Boss__c: account } });
    rep = world.as('a1');
  }, 180_000);
  afterAll(() => world?.close());

  // The names of fields are told to everybody whose pages have to notice a change of the design; nothing else about them is.
  const NAMES = /Hush__c|Hush_Money__c|Boss__[cr]/g;
  const told = (answer: Pick<Answer, 'bytes' | 'headers'>): readonly string[] => toldIn(textsIn(answer.bytes, answer.headers));
  const toldIn = (text: string): readonly string[] => {
    return [WORD, 'Hush', 'Boss', BOSS, account].filter((word) => text.includes(word)).concat(/73[,.]?515[,.]?321/.test(text) ? ['the amount'] : []);
  };

  it('is there for the manager, or nothing here says anything', async () => {
    const page = await world.as('ma').call('GET', `/records/Lead/${lead}`);
    expect(told(page)).toEqual(expect.arrayContaining([WORD, BOSS, 'the amount']));
    const { records } = await world.as('ma').good('POST', '/query', { object: 'Lead', fields: ['LastName'], filters: [{ field: 'Hush__c', operator: 'equals', value: WORD }] });
    expect(records).toHaveLength(1);
  });

  it('is in nothing that the program shows of the person\'s own record', async () => {
    const paths = [
      `/records/Lead/${lead}`, `/records/Lead/${lead}/history`, `/pages/record/Lead/${lead}`, `/objects/Lead/describe`, `/objects/Lead/layout?recordId=${lead}`, `/objects/Lead/layout`, '/records/Lead/new-defaults', `/lists/Lead`, `/search?q=${WORD}`, `/search/suggest?q=${WORD}`,
      `/activities/${lead}`, `/feed/${lead}`, '/recent', '/session', '/changes?since=0', '/report-types/LeadList', '/reports', `/records/Account/${account}`,
    ];
    const faults: string[] = [];
    for (const path of paths) {
      const answer = await rep.call('GET', path);
      const found = (path.startsWith('/changes') ? toldIn(JSON.stringify(answer.body).replace(NAMES, '')) : told(answer)).filter((word) => !(path.includes('Account') && (word === BOSS || word === account)) && !(path.includes('/search') && word === WORD && !answer.body.records));
      if (answer.status >= 500 || found.length > 0) faults.push(`GET ${path} (${answer.status}) shows ${found.join(', ')}`);
    }
    const clone = await rep.call('POST', `/records/Lead/${lead}/clone-defaults`, {});
    if (told(clone).length > 0) faults.push(`a copy (${clone.status}) shows ${told(clone).join(', ')}`);
    expect(faults).toEqual([]);
  });

  it.each(Object.keys(ASKS))('%s: answered like a field that never was', async (what) => {
    for (const field of what === 'its lookup box' ? ['Boss__c'] : [...HIDDEN, 'Boss__c.Name', 'Boss__r.Name', 'Boss__c.Phone']) {
      const ask = async (name: string): Promise<string> => {
        const [method, path, body] = ASKS[what]!(name, lead);
        const { status, bytes } = await rep.call(method, path, body);
        return `${status} ${bytes.toString('utf8').replaceAll(name, '<field>').replace(/[A-Za-z0-9]{18}|\d{4}-\d\d-\d\dT[\d:.]+Z/g, '*')}`;
      };
      const never = await ask(field.replace(/Hush__c|Hush_Money__c|Boss__c|Boss__r/, (name) => (name.endsWith('__r') ? 'Never_Was__r' : 'Never_Was__c')));
      const real = await ask(field);
      if (SAID.has(what)) expect(toldIn(real), field).toEqual([]);
      else expect(real, field).toBe(never);
      expect(never, field).toMatch(/^[2-4]/);
    }
    if (what.startsWith('a value')) expect((await rep.good('POST', '/query', { object: 'Lead', fields: ['LastName'], filters: [{ field: 'LastName', operator: 'equals', value: 'With it' }] })).records).toEqual([]);
    const { rows: [row] } = await world.core.db.query('SELECT hush__c, boss__c FROM o_lead WHERE id = $1', [lead]);
    expect(row).toEqual({ hush__c: WORD, boss__c: account });
  });

  it('makes no rows either: a report joined by the hidden lookup, or filtered by who has one, is refused', async () => {
    const report = (body: object) => ['POST', '/reports/run', { body: { name: 'Mine', format: 'Tabular', scope: 'organization', showDetails: true, ...body } }] as const;
    const joined = report({ reportType: 'Account$Lead.Boss__c', columns: [{ field: 'Name' }, { field: 'Lead$LastName' }] });
    const crossed = (join: string, criteria: readonly object[] = []) => report({ reportType: 'AccountList', columns: [{ field: 'Name' }], crossFilters: [{ operation: 'with', primaryTableColumn: 'Id', relatedTable: 'Lead', relatedTableJoinColumn: join, criteriaItems: criteria }] });
    const opened = await world.as('ma').call(...joined);
    expect([opened.status, opened.bytes.toString('utf8').includes(BOSS)]).toEqual([200, true]);
    expect((await world.as('ma').call(...crossed('Boss__c'))).status).toBe(200);
    expect(await rep.call(...joined)).toMatchObject({ status: 400, body: { message: 'There is no report type named "Account$Lead.Boss__c".' } });
    expect((await rep.call('GET', '/report-types/Account$Lead.Boss__c')).status).toBe(400);
    const [hidden, never] = [await rep.call(...crossed('Boss__c')), await rep.call(...crossed('Never_Was__c'))];
    expect(hidden.status).toBe(400);
    expect(hidden.bytes.toString('utf8').replaceAll('Boss__c', '*')).toBe(never.bytes.toString('utf8').replaceAll('Never_Was__c', '*'));
  });

  it('is in no report that somebody else made for everybody', async () => {
    const body = { name: 'Everything', reportType: 'LeadList', format: 'Tabular', scope: 'organization', showDetails: true, columns: ['LastName', 'Hush__c', 'Hush_Money__c', 'Boss__c', 'Boss__r.Name', 'Boss__r.Phone'].map((field) => ({ field })) };
    const { version } = await world.as('ada').good('POST', '/builder/designs', { kind: 'report', name: 'Everything', label: 'Everything', body });
    await world.as('ada').good('POST', '/builder/designs/report/Everything/activate', { version });
    expect(told(await world.as('ma').call('GET', '/reports/Everything'))).toContain(BOSS);
    const seen = await rep.call('GET', '/reports/Everything');
    expect(seen.status).toBe(200);
    expect(told(seen)).toEqual([]);
  });

  describe('for a role that may import and export', () => {
    beforeAll(async () => {
      const { roles } = await world.as('ada').good('GET', '/team/roles');
      const role = roles.find((r: { id: string }) => r.id === 'rep');
      const all = (rights: object): object => ({ ...rights, import: true, export: true });
      await world.as('ada').good('PUT', '/team/roles/rep', { objects: Object.fromEntries(Object.entries(role.objects).map(([name, rights]) => [name, all(rights as object)])), others: all(role.others), program: role.program });
    });

    it('is in no list that somebody else made for everybody', async () => {
      await world.as('ada').good('POST', '/lists/Lead', { label: 'Everything', name: 'Everything', shared: true, body: { filterScope: 'Everything', columns: ['LastName', 'Hush__c', 'Hush_Money__c', 'Boss__c', 'Boss__r.Name'], filters: [], booleanFilter: null } });
      expect(told(await world.as('ma').call('POST', '/lists/Lead/Everything/query', {}))).toContain(BOSS);
      const seen = await rep.call('POST', '/lists/Lead/Everything/query', {});
      expect(seen.status).toBe(200);
      expect(toldIn(seen.bytes.toString('utf8').replace(NAMES, ''))).toEqual([]);
      // Nor among the names that an AI program of the person begins with.
      const columnsFor = async (who: As) => (await who.good('GET', '/ai/names/Lead')).lists.find((l: { label: string }) => l.label === 'Everything').columns;
      expect(await columnsFor(world.as('ma'))).toContain('Hush__c');
      expect(await columnsFor(rep)).toEqual(['LastName']);
    });

    it.each(['all', 'visible'] as const)('is in no file of a list or a report (%s columns)', async (columns) => {
      for (const source of [{ object: 'Lead', spec: { object: 'Lead' } }, { list: { object: 'Lead', name: 'Everything', query: {} } }, { report: 'Everything' }]) {
        const started = await rep.call('POST', '/data/exports', { source, format: 'csv', columns });
        expect(started.status, JSON.stringify([source, started.body])).toBe(200);
        await world.core.data.exports.finished(started.body.id);
        const file = await rep.call('GET', `/data/exports/${started.body.id}/file`);
        expect(file.status, JSON.stringify(source)).toBe(200);
        expect(file.bytes.toString('utf8')).toContain('With a secret');
        expect(told(file), JSON.stringify(source)).toEqual([]);
      }
    });

    it('can\'t be filled by an import, nor find a record for it, and the preview of one doesn\'t show it', async () => {
      expect(told(await rep.call('GET', '/data/import-fields/Lead'))).toEqual([]);
      const plan = async (text: string, mapping: readonly object[], more: object) => {
        const { body: { id } } = await rep.upload('/data/imports', 'leads.csv', Buffer.from(text), { object: 'Lead' });
        const planned = await rep.call('PUT', `/data/imports/${id}/plan`, { object: 'Lead', mode: 'insert', mapping, ...more });
        return { id, planned, preview: await rep.call('POST', `/data/imports/${id}/preview`, {}) };
      };
      const filled = await plan('Last Name,Company,More\r\nBy import,New,Taken', [{ column: 'Last Name', field: 'LastName' }, { column: 'Company', field: 'Company' }, { column: 'More', field: 'Hush__c' }], {});
      expect([filled.planned.status, filled.preview.status].some((status) => status >= 400), JSON.stringify([filled.planned.body, filled.preview.body])).toBe(true);
      const own = await plan(`Id,Company\r\n${lead},Plain Company`, [{ column: 'Id', field: 'Id' }, { column: 'Company', field: 'Company' }], { mode: 'update', matchField: 'Id' });
      expect(own.planned.status, JSON.stringify(own.planned.body)).toBe(200);
      await world.core.data.imports.finished(own.id);
      expect(told(await rep.call('GET', `/data/imports/${own.id}`))).toEqual([]);
    });
  });
});
