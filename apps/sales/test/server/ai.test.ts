import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiMode, HistoryView } from '@sales-suite/platform/api';
import type { SalesRoute } from '../../src/server/http/route.js';
import { runJob } from '../../src/jobs/jobs.js';
import { allRoutes } from '../../src/server/routes/index.js';
import { MONDAY, PORT, fromPage, serverWorld, type ServerWorld } from './world.js';

/** What an AI program may do with the server, in each position of the switch. */
let world: ServerWorld;
let routes: readonly SalesRoute[];
let canary = '';
/** Stands in every field of one lead, one task and one account, and nowhere else. */
const SECRET = 'Quillfeather';

const good = async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await world.call(method, path, body, fromPage(method));
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 400)}`).toBe(200);
  return answer.body;
};
/** What a browser sends with a request of the settings page. */
const PAGE = { origin: `http://127.0.0.1:${PORT}` };
const mode = async (to: AiMode): Promise<void> => { expect((await world.call('PUT', '/ai', { mode: to }, PAGE)).status).toBe(200); };

/** The person says yes to everything that waits at the bell. */
const sayYes = async (): Promise<void> => { for (const { id } of await good('GET', '/ai/asks')) await good('POST', '/ai/asks', { id, yes: true }); };
/** What the AI program does only after a yes: refused at first, then done. */
async function afterYes(...asked: Parameters<ServerWorld['ai']>): ReturnType<ServerWorld['ai']> {
  expect(await world.ai(...asked)).toMatchObject({ status: 403, body: { message: expect.stringContaining('has to say yes first') } });
  await sayYes();
  return world.ai(...asked);
}

beforeAll(async () => {
  world = await serverWorld({ leads: 3 });
  routes = allRoutes(world.core, null);
  canary = (await good('POST', '/records/Lead', { values: { FirstName: SECRET, LastName: SECRET, Company: `${SECRET} Works`, Title: SECRET, City: SECRET, Description: SECRET, Email: `${SECRET}@example.com`, Status: 'Contacted' } })).id;
  await good('POST', '/records/Task', { values: { Subject: `Call ${SECRET}`, WhoId: canary } });
  await good('POST', '/records/Account', { values: { Name: `${SECRET} Holdings` } });
}, 180_000);
afterAll(() => world.close());

/** Values for the places in an address that lead to something that is there. */
function addressOf(path: string, values: Readonly<Record<string, string>>): string {
  return path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(values[name] ?? canary));
}
const PLACES = [
  { object: 'Lead', id: '', kind: 'object', name: 'Lead', app: 'Sales', step: 'next', view: 'AllLeads' },
  { object: 'Lead', id: '', kind: 'report', name: 'Open_Leads_by_Status', app: 'Sales', step: 'next', view: 'AllLeads' },
  { object: 'Lead', id: '', kind: 'listView', name: 'Lead.AllLeads', app: 'Sales', step: 'next', view: 'AllLeads' },
] as const;
/** One body that fits many requests: what a route does not know it leaves alone. */
const BODY = {
  object: 'Lead', fields: ['Name', 'Company', 'Email'], recordId: '', name: 'Lead', kind: 'object', label: 'Lead', body: { reportType: 'LeadList', format: 'Tabular', columns: [{ field: 'Name' }] },
  target: { kind: 'field', name: 'Lead.City' }, from: [], values: { LastName: 'x' }, q: SECRET, source: 'Company', resultType: 'string', triggers: [], version: 1, text: '', mode: 'records', limit: 10,
};

describe('the position "Build only"', () => {
  it('is where a new installation stands', async () => {
    expect(await good('GET', '/ai')).toEqual({ mode: 'build', lastUsed: null, command: null });
  });

  it('gives no record through any route, whatever is asked', async () => {
    const opened: string[] = [];
    for (const route of routes) {
      for (const place of PLACES) {
        const path = `${addressOf(route.path, { ...place, id: canary })}${route.method === 'GET' ? `?object=Lead&kind=${place.kind}&name=${encodeURIComponent(place.name)}&recordId=${canary}&since=0` : ''}`;
        // What erases or changes a design of the program is tried by its own tests; here only the refusal counts.
        if (route.method === 'DELETE' || /activate|delete$|rename|restore|clone|share/.test(route.path)) continue;
        const answer = await world.ai(route.method, path, route.method === 'GET' ? undefined : { ...BODY, recordId: canary });
        if (answer.status !== 403) opened.push(`${route.method} ${route.path}`);
        expect(JSON.stringify(answer.body), `${route.method} ${path}`).not.toContain(SECRET);
      }
    }
    // The other half of the test: the walk did reach what is open.
    expect(new Set(opened).size).toBeGreaterThan(25);
    expect(await good('GET', '/ai')).toMatchObject({ mode: 'build' });
  });

  it('closes every route that is not for building', async () => {
    const BUILDING = /^\/(builder\/|objects\/:object\/(describe|layout)$|report-types\/:name$|ai$|ai\/plan$|ai\/names(\/:object)?$|apps\/own$|changes$|address-lists$)/;
    for (const route of routes) {
      if (BUILDING.test(route.path)) continue;
      const answer = await world.ai(route.method, addressOf(route.path, PLACES[0]), route.method === 'GET' ? undefined : {});
      expect([`${route.method} ${route.path}`, answer.status]).toEqual([`${route.method} ${route.path}`, 403]);
      expect(answer.body.error).toMatch(/^(The AI connection is set to "Build only"|An AI program can't do this)/);
    }
    // Nothing that erases for good, that turns a value into another one on all records, or that shows records.
    for (const [method, path] of [['POST', `/builder/bin/${canary}/erase`], ['POST', '/builder/fields/Lead/LeadSource/replace-value'], ['POST', '/builder/fields/Lead/City/preview-change'], ['GET', '/builder/flows/runs'], ['PUT', '/ai'], ['DELETE', '/sample-data'], ['GET', '/not-sent']] as const) {
      expect((await world.ai(method, path, method === 'GET' ? undefined : { mode: 'records' })).status, path).toBe(403);
    }
  });

  it('holds for a program that brings a key and doesn\'t say what it is, also without a team', async () => {
    const quiet = { authorization: `Bearer ssk_${'a'.repeat(43)}` };
    for (const path of ['/flows/waiting', `/records/Lead/${canary}`]) {
      expect((await world.call('GET', path)).status, path).toBe(200);
      expect((await world.call('GET', path, undefined, quiet)).status, path).toBe(403);
    }
  });

  it('closes a route that nobody put on a list', async () => {
    const { refusalForAi } = await import('../../src/server/http/ai-routes.js');
    for (const at of ['off', 'build', 'records'] as const) expect(refusalForAi({ method: 'GET', path: '/a-new-route' }, at), at).not.toBeNull();
  });

  const get = (object: string, next: string) => ({ name: 'Get_It', label: 'Get It', object, getFirstRecordOnly: true, storeOutputAutomatically: true, connector: { targetReference: next } });
  const debug = (body: object, more: object = {}) => world.ai('POST', '/builder/flows/debug', { name: 'Try_It', body, ...more });

  /** No company of any lead that is there stands in the answer. */
  const holdsNoLead = async (answer: unknown): Promise<void> => {
    const { records: leads } = await good('POST', '/query', { object: 'Lead', fields: ['Company'] });
    expect(leads.length).toBeGreaterThanOrEqual(4);
    for (const { values } of leads) expect(JSON.stringify(answer)).not.toContain(values.Company);
  };

  it('tries an automation on made-up values and finds none of the records that are there', async () => {
    const flow = {
      label: 'Try it', processType: 'AutoLaunchedFlow', status: 'Draft', start: { connector: { targetReference: 'Get_It' } }, recordLookups: [get('Lead', 'Keep')],
      variables: [{ name: 'found', dataType: 'String', isCollection: false, isInput: false, isOutput: true }], assignments: [{ name: 'Keep', label: 'Keep', assignmentItems: [{ assignToReference: 'found', operator: 'Assign', value: { elementReference: 'Get_It.Company' } }] }],
    };
    const tried = await debug(flow);
    expect(tried.status, JSON.stringify(tried.body).slice(0, 400)).toBe(200);
    expect(JSON.stringify(tried.body)).not.toMatch(new RegExp(`${SECRET}|Example Test Company|Springfield|example\\.com`));
    // Get Records found nothing at all: not the lead with the name above, and not any other lead either.
    expect(tried.body.result).toMatchObject({ status: 'finished', outputs: { found: null } });
    await holdsNoLead(tried.body);
    // The person sees it, so the automation itself does work.
    expect(JSON.stringify(await good('POST', '/builder/flows/debug', { name: 'Try_It', body: flow }))).toMatch(/Works|Company|LLC|Group|Inc/);
  });

  it('shows no records on the screens of an automation either', async () => {
    const flow = {
      label: 'Try it', processType: 'Flow', status: 'Draft', start: { connector: { targetReference: 'Get_It' } }, recordLookups: [get('Lead', 'Show')],
      screens: [{ name: 'Show', label: 'Show', fields: [{ name: 'Words', fieldType: 'DisplayText', fieldText: 'Company: {!Get_It.Company}' }] }],
    };
    const tried = await debug(flow);
    expect(JSON.stringify(tried.body)).not.toMatch(new RegExp(`${SECRET}|Example Test Company|Springfield`));
    expect(JSON.stringify(tried.body)).toContain('Company: ');
    await holdsNoLead(tried.body);
    for (const more of [{ recordId: canary }, { record: { id: canary } }, { rollback: false }]) expect((await debug(flow, more)).status, JSON.stringify(more)).toBe(403);
  });

  it('leaves nothing behind that a tried automation made', async () => {
    const flow = {
      label: 'Try it', processType: 'AutoLaunchedFlow', status: 'Draft', start: { connector: { targetReference: 'Make' } },
      recordCreates: [{ name: 'Make', label: 'Make', object: 'Account', inputAssignments: [{ field: 'Name', value: { stringValue: 'Made by a test run' } }], connector: { targetReference: 'Get_It' } }],
      // It finds what it has made itself, or nothing after a "Create Records" could be tried.
      recordLookups: [get('Account', 'Keep')], variables: [{ name: 'found', dataType: 'String', isCollection: false, isInput: false, isOutput: true }],
      assignments: [{ name: 'Keep', label: 'Keep', assignmentItems: [{ assignToReference: 'found', operator: 'Assign', value: { stringValue: 'Found: ' } }, { assignToReference: 'found', operator: 'Add', value: { elementReference: 'Get_It.Name' } }] }],
    };
    const tried = await debug(flow);
    expect(JSON.stringify(tried.body)).toContain('Found: Made by a test run');
    expect((await good('POST', '/query', { object: 'Account', fields: ['Name'], filters: [{ field: 'Name', operator: 'equals', value: 'Made by a test run' }] })).records).toEqual([]);
  });
});

describe('what an AI program builds', () => {
  it('is saved and activated like the person\'s own, and the history says who made it', async () => {
    const made = await world.ai('POST', '/builder/objects', { name: 'Berth__c', label: 'Berth', pluralLabel: 'Berths', nameField: { type: 'Text', label: 'Berth Name' } });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect((await world.ai('POST', '/builder/fields/Berth__c', { name: 'Length__c', label: 'Length', body: { label: 'Length', type: 'Text', length: 80 } })).status).toBe(200);
    expect((await world.ai('POST', '/builder/designs', { kind: 'app', name: 'Harbor', label: 'Harbor', body: { label: 'Harbor', tabs: ['standard-home', 'Berth__c'], icon: 'utility:anchor', color: '#1B5E9E' } })).status).toBe(200);
    expect((await good('GET', '/apps/own')).map((a: { name: string }) => a.name)).toEqual(['Harbor']);
    await good('POST', '/builder/fields/Berth__c', { name: 'By_Hand__c', label: 'By Hand', body: { label: 'By Hand', type: 'Checkbox', defaultValue: 'false' } });
    const { entries }: HistoryView = await good('GET', '/builder/history');
    const of = (name: string) => entries.find((e) => e.ref.name === name)!;
    expect(of('Berth__c')).toMatchObject({ throughAi: true });
    expect(of('Harbor')).toMatchObject({ throughAi: true });
    expect(of('Berth__c.By_Hand__c')).not.toHaveProperty('throughAi');
    expect(await good('GET', '/ai')).toMatchObject({ lastUsed: { client: 'Test Client', at: expect.any(String) } });
  });

  it('hears no value of a record when a field can\'t become unique', async () => {
    for (let i = 0; i < 2; i += 1) await good('POST', '/records/Lead', { values: { LastName: `Twin ${i}`, Company: 'Twins', City: SECRET } });
    const now = await good('GET', '/builder/designs/field/Lead.City');
    const body = { ...now.body, unique: true };
    const check = await world.ai('POST', '/builder/designs/check', { kind: 'field', name: 'Lead.City', label: now.label, body });
    const save = await world.ai('PUT', '/builder/designs/field/Lead.City', { label: now.label, body, baseVersion: now.version });
    for (const answer of [check, save]) {
      expect(JSON.stringify(answer.body)).toContain("can't be unique: 3 records share a value");
      expect(JSON.stringify(answer.body)).not.toContain(SECRET);
    }
    expect(JSON.stringify((await world.call('PUT', '/builder/designs/field/Lead.City', { label: now.label, body, baseVersion: now.version })).body)).toContain(`have the value \\"${SECRET}\\"`);
  });

  it('never takes a value away that a record holds, before the person said yes', async () => {
    await good('POST', '/records/Berth__c', { values: { Name: 'North 1', Length__c: 'forty feet and a bit' } });
    const path = '/builder/designs/field/Berth__c.Length__c';
    const { label, body, version } = await good('GET', path);
    const change = { label, body: { ...body, length: 5 }, baseVersion: version, confirmDataLoss: true };
    const refused = await world.ai('PUT', path, change);
    expect([refused.status, refused.body.error]).toEqual([403, expect.stringContaining('Nothing was changed yet: your person has to say yes first.')]);
    expect((await world.call('PUT', path, change)).status).toBe(200);
  });

  it('goes to the bin when it is deleted, and only the person erases it', async () => {
    expect((await world.ai('DELETE', '/builder/designs/field/Berth__c.By_Hand__c')).status).toBe(200);
    const [gone] = await good('GET', '/builder/bin?kind=field');
    expect(gone).toMatchObject({ name: 'Berth__c.By_Hand__c' });
    expect((await world.ai('POST', `/builder/bin/${gone.id}/erase`)).status).toBe(403);
    expect((await world.ai('POST', `/builder/bin/${gone.id}/restore`, {})).status).toBe(200);
  });

  it('is not erased by itself after 15 days when the AI program deleted it, and comes back with its records', async () => {
    const DAY = 86_400_000;
    const { records: [berth] } = await good('POST', '/query', { object: 'Berth__c', fields: ['Name'] });
    await good('POST', '/records/Note', { values: { Title: 'About the berth', ParentId: berth.id } });
    await good('POST', '/builder/objects', { name: 'Pier__c', label: 'Pier', pluralLabel: 'Piers', nameField: { type: 'Text', label: 'Pier Name' } });
    await good('DELETE', '/builder/designs/object/Pier__c');
    const app = await good('GET', '/builder/designs/app/Harbor');
    await good('PUT', '/builder/designs/app/Harbor', { label: app.label, body: { ...app.body, tabs: ['standard-home'] }, baseVersion: app.version });
    expect((await afterYes('DELETE', '/builder/designs/object/Berth__c')).status).toBe(200);
    const binned = async (): Promise<Record<string, unknown>[]> => good('GET', '/builder/bin?kind=object');
    expect(await binned()).toEqual([expect.objectContaining({ name: 'Berth__c', throughAi: true, expiresAt: null }), expect.objectContaining({ name: 'Pier__c', expiresAt: expect.any(String) })]);

    world.clock.now = new Date(MONDAY.getTime() + 16 * DAY);
    expect(await runJob(world.core, 'purge-bins')).toBe('done');
    // What the person deleted is gone for good. What the AI program deleted waits for the person.
    const [kept, ...others] = await binned();
    expect([kept, others]).toEqual([expect.objectContaining({ name: 'Berth__c' }), []]);
    await good('POST', `/builder/bin/${kept!.id}/restore`, {});
    expect((await good('GET', `/records/Berth__c/${berth.id}`)).values).toMatchObject({ Name: 'North 1', Length__c: 'forty' });
    expect((await good('POST', '/query', { object: 'Note', fields: ['Title'], filters: [{ field: 'ParentId', operator: 'equals', value: berth.id }] })).records).toHaveLength(1);

    // A field with its values waits in the same way.
    expect((await afterYes('DELETE', '/builder/designs/field/Berth__c.Length__c')).status).toBe(200);
    world.clock.now = new Date(MONDAY.getTime() + 40 * DAY);
    expect(await runJob(world.core, 'purge-bins')).toBe('done');
    const [field] = await good('GET', '/builder/bin?kind=field');
    expect(field).toMatchObject({ name: 'Berth__c.Length__c', throughAi: true, expiresAt: null });
    await good('POST', `/builder/bin/${field.id}/restore`, {});
    expect((await good('GET', `/records/Berth__c/${berth.id}`)).values).toMatchObject({ Length__c: 'forty' });

    // The person erases it when they want to.
    expect((await afterYes('DELETE', '/builder/designs/object/Berth__c')).status).toBe(200);
    const [again] = await binned();
    await good('POST', `/builder/bin/${again!.id}/erase`, {});
    expect(await binned()).toEqual([]);
    world.clock.now = MONDAY;
  });

  it('waits for the person also when it went with a whole app', async () => {
    await good('POST', '/builder/objects', { name: 'Slip__c', label: 'Slip', pluralLabel: 'Slips', nameField: { type: 'Text', label: 'Slip Name' } });
    await good('POST', '/builder/designs', { kind: 'app', name: 'Marina', label: 'Marina', body: { label: 'Marina', tabs: ['Slip__c'], icon: 'utility:anchor', color: '#0B827C' } });
    const slip = await good('POST', '/records/Slip__c', { values: { Name: 'South 1' } });
    const { parts } = (await world.ai('POST', '/builder/apps/Marina/delete-check', {})).body;
    expect(parts).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'object', name: 'Slip__c' })]));
    const went = await afterYes('POST', '/builder/apps/Marina/delete', { parts: parts.map((p: { id: string }) => p.id), switchOff: true });
    expect(went.status, JSON.stringify(went.body).slice(0, 300)).toBe(200);

    world.clock.now = new Date(MONDAY.getTime() + 16 * 86_400_000);
    expect(await runJob(world.core, 'purge-bins')).toBe('done');
    world.clock.now = MONDAY;
    const [app] = (await good('GET', '/builder/bin?kind=app')).filter((b: { name: string }) => b.name === 'Marina');
    expect(app).toMatchObject({ throughAi: true, expiresAt: null });
    await good('POST', `/builder/bin/${app.id}/restore`, {});
    expect((await good('GET', `/records/Slip__c/${slip.id}`)).values).toMatchObject({ Name: 'South 1' });
  });
});

describe('an automation that an AI program built', () => {
  const start = { object: 'Task', triggerType: 'RecordAfterSave', recordTriggerType: 'Create', connector: { targetReference: 'Step' } };
  const flow = <T extends object>(more: T) => ({ label: 'Tidy', processType: 'AutoLaunchedFlow', status: 'Active', start, ...more });
  const contacted = { filterLogic: 'and', filters: [{ field: 'Status', operator: 'EqualTo', value: { stringValue: 'Contacted' } }] };
  const marked = [{ field: 'Description', value: { stringValue: 'Overwritten' } }];
  const deletes = flow({ recordDeletes: [{ name: 'Step', label: 'Delete the leads', object: 'Lead', ...contacted }] });
  const REFUSAL = /^This automation deletes or changes records that are already there \(the step "[^"]+"( of "[^"]+", which it calls)?\)\. The person switches it on in the App Builder\.$/;
  const BY_SCHEDULE = /^A schedule starts this automation with nobody doing anything, and it makes records or sends something \(the step "[^"]+"( of "[^"]+", which it calls)?\)\. The person switches it on in the App Builder\.$/;
  let made = 0;
  /** Saved through the AI program, then switched on through it or by the person. */
  const switchedOn = async (body: object, by: 'ai' | 'call' = 'ai', name = `Tidy_${++made}`) => {
    const saved = await world.ai('POST', '/builder/designs', { kind: 'flow', name, label: name, body });
    expect(saved.status, JSON.stringify(saved.body).slice(0, 400)).toBe(200);
    return { name, answer: await world[by]('POST', `/builder/designs/flow/${name}/activate`, { version: 1 }) };
  };
  const off = (name: string) => good('POST', `/builder/designs/flow/${name}/activate`, { version: null });
  const canaryNow = async () => (await world.call('GET', `/records/Lead/${canary}`)).body.values;

  it('is not switched on by the AI program when it deletes records, so a task made by hand deletes no lead', async () => {
    const { name, answer } = await switchedOn(deletes);
    expect([answer.status, answer.body.error]).toEqual([403, expect.stringMatching(REFUSAL)]);
    expect(answer.body.error).toContain('the step "Delete the leads"');
    await good('POST', '/records/Task', { values: { Subject: 'Made by hand' } });
    expect(await canaryNow()).toMatchObject({ LastName: SECRET, Description: SECRET });
    // The person can: it is their program and their records.
    expect((await world.call('POST', `/builder/designs/flow/${name}/activate`, { version: 1 })).status).toBe(200);
    await off(name);
  });

  it('is not switched on when it changes records that it picks by conditions, also by a schedule or when it finds a match', async () => {
    const refused = async (body: object): Promise<void> => {
      const { answer } = await switchedOn(body);
      expect([answer.status, answer.body.error], JSON.stringify(body).slice(0, 200)).toEqual([403, expect.stringMatching(REFUSAL)]);
    };
    await refused(flow({ recordUpdates: [{ name: 'Step', label: 'Mark the leads', object: 'Lead', ...contacted, inputAssignments: marked }] }));
    await refused(flow({ recordLookups: [{ name: 'Step', label: 'Find', object: 'Lead', ...contacted, getFirstRecordOnly: false, storeOutputAutomatically: true, connector: { targetReference: 'Change' } }], recordUpdates: [{ name: 'Change', label: 'Change them', inputReference: 'Step' }] }));
    await refused(flow({ recordCreates: [{ name: 'Step', label: 'Make or change', object: 'Lead', ...contacted, operationOneMatchingRecord: 'UpdateMatchingRecord', operationMultMatchingRecords: 'UpdateLatestRecord', inputAssignments: [{ field: 'LastName', value: { stringValue: 'Changed' } }, { field: 'Company', value: { stringValue: 'Changed' } }] }] }));
    // Each of the two settings alone is enough.
    const matching = { name: 'Step', label: 'Make or change', object: 'Lead', ...contacted, inputAssignments: [{ field: 'LastName', value: { stringValue: 'Changed' } }, { field: 'Company', value: { stringValue: 'Changed' } }] };
    await refused(flow({ recordCreates: [{ ...matching, operationOneMatchingRecord: 'UpdateMatchingRecord', operationMultMatchingRecords: 'SkipAllRecords' }] }));
    await refused(flow({ recordCreates: [{ ...matching, operationOneMatchingRecord: 'SkipMatchingRecord', operationMultMatchingRecords: 'UpdateLatestRecord' }] }));
    // Started by a schedule, the "starting record" is every lead that the conditions find. Nobody does anything, and five minutes later it has run.
    await refused({
      label: 'Nightly', processType: 'AutoLaunchedFlow', status: 'Active',
      start: { object: 'Lead', triggerType: 'Scheduled', ...contacted, schedule: { frequency: 'Once', startDate: '2026-12-01', startTime: '08:00:00.000Z' }, connector: { targetReference: 'Step' } },
      recordUpdates: [{ name: 'Step', label: 'Mark it', inputReference: '$Record', inputAssignments: marked }],
    });
    world.clock.now = new Date(MONDAY.getTime() + 10 * 60_000);
    expect(await runJob(world.core, 'scheduled-automations')).toBe('done');
    world.clock.now = MONDAY;
    await good('POST', '/records/Task', { values: { Subject: 'Made by hand too' } });
    expect(await canaryNow()).toMatchObject({ LastName: SECRET, Description: SECRET });
  });

  it('is not switched on when it calls an automation that deletes, which the person switched on for another use', async () => {
    const inner = await switchedOn({ label: 'Clear out', processType: 'AutoLaunchedFlow', status: 'Active', start: { connector: { targetReference: 'Step' } }, recordDeletes: deletes.recordDeletes }, 'call', 'Clear_Out');
    expect(inner.answer.status, JSON.stringify(inner.answer.body)).toBe(200);
    const { answer } = await switchedOn(flow({ subflows: [{ name: 'Step', label: 'Call it', flowName: 'Clear_Out' }] }));
    expect([answer.status, answer.body.error]).toEqual([403, expect.stringMatching(REFUSAL)]);
    expect(answer.body.error).toContain('the step "Delete the leads" of "Clear_Out", which it calls');
    // Also when another one stands between.
    const between = await switchedOn({ label: 'Between', processType: 'AutoLaunchedFlow', status: 'Active', start: { connector: { targetReference: 'Step' } }, subflows: [{ name: 'Step', label: 'Call it', flowName: 'Clear_Out' }] }, 'call', 'Clear_Between');
    expect(between.answer.status, JSON.stringify(between.answer.body)).toBe(200);
    const far = await switchedOn(flow({ subflows: [{ name: 'Step', label: 'Call it', flowName: 'Clear_Between' }] }));
    expect([far.answer.status, far.answer.body.error]).toEqual([403, expect.stringMatching(REFUSAL)]);
    await good('POST', '/records/Task', { values: { Subject: 'Made by hand as well' } });
    expect(await canaryNow()).toMatchObject({ LastName: SECRET });
    for (const name of ['Clear_Between', 'Clear_Out']) await off(name);
  });

  it('runs on in no other version when the AI program takes a field out of it, and comes back from the bin only through the person', async () => {
    const { name, answer } = await switchedOn(flow({ recordUpdates: [{ name: 'Step', label: 'Mark the leads', object: 'Lead', filterLogic: 'and', filters: [{ field: 'LastName', operator: 'EqualTo', value: { stringValue: 'Nobody' } }], inputAssignments: [...marked, { field: 'Title', value: { stringValue: 'Seen' } }] }] }), 'call');
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    const takeOut = { target: { kind: 'field', name: 'Lead.Title' }, from: [{ kind: 'flow', name }] };
    const taken = await world.ai('POST', '/builder/uses/take-out', takeOut);
    expect([taken.status, taken.body.error]).toEqual([403, expect.stringContaining('The person takes it out in the App Builder.')]);
    await good('POST', '/builder/uses/take-out', takeOut);
    await off(name);
    await good('DELETE', `/builder/designs/flow/${name}`);
    // One that is active can't be deleted. Should one lie in the bin all the same, it would run as soon as it is back.
    const { rows: [design] } = await world.core.db.query<{ id: string }>('UPDATE crm_designs SET active_version = version WHERE kind = $1 AND name = $2 RETURNING id', ['flow', name]);
    const back = await world.ai('POST', `/builder/bin/${design!.id}/restore`, {});
    expect([back.status, back.body.error]).toEqual([403, expect.stringContaining('The person brings it back in the App Builder.')]);
  });

  it('is not switched on when a schedule starts it and it writes anything, also through an action or an automation that it calls', async () => {
    const nightly = (more: object) => ({
      label: 'Nightly', processType: 'AutoLaunchedFlow', status: 'Active',
      start: { object: 'Lead', triggerType: 'Scheduled', ...contacted, schedule: { frequency: 'Once', startDate: '2026-12-01', startTime: '08:00:00.000Z' }, connector: { targetReference: 'Step' } }, ...more,
    });
    const task = { name: 'Step', label: 'Make a task', object: 'Task', inputAssignments: [{ field: 'Subject', value: { stringValue: 'Made by the schedule' } }, { field: 'WhoId', value: { elementReference: '$Record.Id' } }] };
    const tasks = async (): Promise<number> => (await good('POST', '/query', { object: 'Task', fields: ['Subject'], filters: [{ field: 'Subject', operator: 'equals', value: 'Made by the schedule' }] })).records.length;
    const refused = async (body: object): Promise<void> => {
      const { answer } = await switchedOn(body);
      expect([answer.status, answer.body.error], JSON.stringify(body).slice(0, 200)).toEqual([403, expect.stringMatching(BY_SCHEDULE)]);
    };
    await refused(nightly({ recordCreates: [task] }));
    await refused(nightly({ actionCalls: [{ name: 'Step', label: 'New task', actionType: 'quickAction', actionName: 'NewTask', inputParameters: [{ name: 'Subject', value: { stringValue: 'Made by the schedule' } }] }] }));
    // Called from an automation that a record starts, the same steps are allowed; called by a schedule they are not.
    const inner = await switchedOn({ label: 'Note it', processType: 'AutoLaunchedFlow', status: 'Active', start: { connector: { targetReference: 'Step' } }, recordCreates: [{ ...task, inputAssignments: task.inputAssignments.slice(0, 1) }] }, 'ai', 'Note_It');
    expect(inner.answer.status, JSON.stringify(inner.answer.body)).toBe(200);
    const called = await switchedOn(nightly({ subflows: [{ name: 'Step', label: 'Call it', flowName: 'Note_It' }] }));
    expect([called.answer.status, called.answer.body.error]).toEqual([403, expect.stringMatching(BY_SCHEDULE)]);
    expect(called.answer.body.error).toContain('the step "Make a task" of "Note_It", which it calls');
    world.clock.now = new Date(MONDAY.getTime() + 10 * 60_000);
    expect(await runJob(world.core, 'scheduled-automations')).toBe('done');
    world.clock.now = MONDAY;
    expect(await tasks()).toBe(0);
    // The person can, and then it runs.
    const own = await switchedOn(nightly({ recordCreates: [task] }), 'call');
    expect(own.answer.status, JSON.stringify(own.answer.body)).toBe(200);
    await off(own.name);
    await off('Note_It');
  });

  it('is not switched on in a version that writes when an automation that a schedule starts calls it already', async () => {
    const quiet = { name: 'Think', label: 'Think', assignmentItems: [{ assignToReference: 'kept', operator: 'Assign', value: { stringValue: 'x' } }] };
    const variables = [{ name: 'kept', dataType: 'String', isCollection: false, isInput: false, isOutput: false }];
    const calls = (flowName: string, more: object = {}) => ({ label: 'Calls', processType: 'AutoLaunchedFlow', status: 'Active', start: { connector: { targetReference: 'Step' }, ...more }, subflows: [{ name: 'Step', label: 'Call it', flowName }] });
    const inner = await switchedOn({ label: 'Think', processType: 'AutoLaunchedFlow', status: 'Active', start: { connector: { targetReference: 'Think' } }, variables, assignments: [quiet] }, 'ai', 'Quiet_Inner');
    const between = await switchedOn(calls('Quiet_Inner'), 'ai', 'Quiet_Between');
    const nightly = await switchedOn(calls('Quiet_Between', { object: 'Lead', triggerType: 'Scheduled', ...contacted, schedule: { frequency: 'Once', startDate: '2026-12-01', startTime: '08:00:00.000Z' } }), 'ai', 'Quiet_Nightly');
    for (const { answer } of [inner, between, nightly]) expect(answer.status, JSON.stringify(answer.body)).toBe(200);

    const writes = { label: 'Think', processType: 'AutoLaunchedFlow', status: 'Active', start: { connector: { targetReference: 'Step' } }, recordCreates: [{ name: 'Step', label: 'Make a task', object: 'Task', inputAssignments: [{ field: 'Subject', value: { stringValue: 'Made in a roundabout way' } }] }] };
    expect((await world.ai('PUT', '/builder/designs/flow/Quiet_Inner', { label: 'Quiet_Inner', body: writes, baseVersion: 1 })).status).toBe(200);
    const again = await world.ai('POST', '/builder/designs/flow/Quiet_Inner/activate', { version: 2 });
    expect([again.status, again.body.error]).toEqual([403, 'A schedule starts this automation (through "Quiet_Nightly") with nobody doing anything, and it makes records or sends something (the step "Make a task"). The person switches it on in the App Builder.']);
    world.clock.now = new Date(MONDAY.getTime() + 10 * 60_000);
    expect(await runJob(world.core, 'scheduled-automations')).toBe('done');
    world.clock.now = MONDAY;
    expect((await good('POST', '/query', { object: 'Task', fields: ['Subject'], filters: [{ field: 'Subject', operator: 'equals', value: 'Made in a roundabout way' }] })).records).toEqual([]);

    // With the schedule switched off, nothing starts it by itself any more.
    await off('Quiet_Nightly');
    expect((await world.ai('POST', '/builder/designs/flow/Quiet_Inner/activate', { version: 2 })).status).toBe(200);
    for (const name of ['Quiet_Between', 'Quiet_Inner']) await off(name);
  });

  it('can\'t make the record that started it stand for another one, by any step that keeps a value', async () => {
    const other = (await good('POST', '/records/Lead', { values: { LastName: 'Bystander', Company: 'Bystander Works', Title: 'Untouched', Status: 'Contacted' } })).id;
    const onLead = { ...start, object: 'Lead', recordTriggerType: 'Update' };
    const change = { name: 'Change', label: 'Change it', inputReference: '$Record' };
    const connector = { targetReference: 'Change' };
    const leads = { name: 'Step', label: 'Find', object: 'Lead', filterLogic: 'and', filters: [{ field: 'LastName', operator: 'EqualTo', value: { stringValue: 'Bystander' } }], connector };
    const variables = [{ name: 'one', dataType: 'SObject', objectType: 'Lead', isCollection: false, isInput: false, isOutput: false }];
    const inner = await switchedOn({ label: 'Gives an id', processType: 'AutoLaunchedFlow', status: 'Active', start: { connector: { targetReference: 'Set' } }, variables: [{ name: 'found', dataType: 'String', isCollection: false, isInput: false, isOutput: true }], assignments: [{ name: 'Set', label: 'Set', assignmentItems: [{ assignToReference: 'found', operator: 'Assign', value: { stringValue: other } }] }] }, 'ai', 'Gives_Id');
    expect(inner.answer.status, JSON.stringify(inner.answer.body)).toBe(200);
    const ways = {
      'a record that is found': { recordLookups: [{ ...leads, getFirstRecordOnly: true, outputReference: '$Record' }] },
      'the Id of one that is found': { recordLookups: [{ ...leads, getFirstRecordOnly: true, outputAssignments: [{ field: 'Id', assignToReference: '$record.id' }] }] },
      'an assignment of the whole': { variables, assignments: [{ name: 'Step', label: 'Set', assignmentItems: [{ assignToReference: '$Record', operator: 'Assign', value: { elementReference: 'one' } }], connector }] },
      'an assignment of the Id': { assignments: [{ name: 'Step', label: 'Set', assignmentItems: [{ assignToReference: '$Record.Id', operator: 'Assign', value: { stringValue: other } }], connector }] },
      'a field behind a lookup': { assignments: [{ name: 'Step', label: 'Set', assignmentItems: [{ assignToReference: '$Record.Owner.Id', operator: 'Assign', value: { stringValue: other } }], connector }] },
      'a loop': { recordLookups: [{ ...leads, getFirstRecordOnly: false, storeOutputAutomatically: true, connector: { targetReference: 'Each' } }], loops: [{ name: 'Each', label: 'Each', collectionReference: 'Step', assignNextValueToReference: '$Record', nextValueConnector: connector }] },
      'what a called one gives back': { subflows: [{ name: 'Step', label: 'Call', flowName: 'Gives_Id', outputAssignments: [{ name: 'found', assignToReference: '$Record.Id' }], connector }] },
      'what an action gives back': { actionCalls: [{ name: 'Step', label: 'New task', actionType: 'quickAction', actionName: 'NewTask', inputParameters: [{ name: 'Subject', value: { stringValue: 'x' } }], outputParameters: [{ name: 'recordId', assignToReference: '$Record.Id' }], connector }] },
      'the record that was made': { recordCreates: [{ name: 'Step', label: 'Make', object: 'Lead', inputAssignments: [{ field: 'LastName', value: { stringValue: 'New' } }, { field: 'Company', value: { stringValue: 'New' } }], assignRecordIdToReference: '$Record.Id', connector }] },
    };
    for (const [way, more] of Object.entries(ways)) {
      for (const by of ['ai', 'call'] as const) {
        const { name, answer } = await switchedOn(flow({ start: onLead, recordUpdates: [change], ...more }), by);
        expect([answer.status, answer.body.message ?? answer.body.error], `${way}, ${by}`).toEqual([400, expect.stringContaining('stands for the record that started the automation')]);
        await good('DELETE', `/builder/designs/flow/${name}`);
      }
    }
    await good('PATCH', `/records/Lead/${canary}`, { values: { City: SECRET } });
    expect((await good('GET', `/records/Lead/${other}`)).values).toMatchObject({ LastName: 'Bystander', Title: 'Untouched' });
    await off('Gives_Id');
  });

  it('is not changed or switched off when a running automation of the person deletes by what it gives back', async () => {
    const gives = (value: string) => ({ label: 'Cutoff', processType: 'AutoLaunchedFlow', status: 'Active', start: { connector: { targetReference: 'Set' } }, variables: [{ name: 'limit', dataType: 'String', isCollection: false, isInput: false, isOutput: true }], assignments: [{ name: 'Set', label: 'Set', assignmentItems: [{ assignToReference: 'limit', operator: 'Assign', value: { stringValue: value } }] }] });
    const cutoff = await switchedOn(gives('Nobody'), 'ai', 'Cutoff');
    expect(cutoff.answer.status, JSON.stringify(cutoff.answer.body)).toBe(200);
    const between = await switchedOn({ label: 'Between', processType: 'AutoLaunchedFlow', status: 'Active', start: { connector: { targetReference: 'Step' } }, subflows: [{ name: 'Step', label: 'Ask', flowName: 'Cutoff' }] }, 'ai', 'Between');
    expect(between.answer.status, JSON.stringify(between.answer.body)).toBe(200);
    const tidy = await switchedOn(flow({ variables: [{ name: 'limit', dataType: 'String', isCollection: false, isInput: false, isOutput: false }], subflows: [{ name: 'Step', label: 'Ask', flowName: 'Cutoff', outputAssignments: [{ name: 'limit', assignToReference: 'limit' }], connector: { targetReference: 'More' } }, { name: 'More', label: 'More', flowName: 'Between', connector: { targetReference: 'Gone' } }], recordDeletes: [{ name: 'Gone', label: 'Delete the leads', object: 'Lead', filterLogic: 'and', filters: [{ field: 'LastName', operator: 'EqualTo', value: { elementReference: 'limit' } }] }] }), 'call', 'Tidy_Up');
    expect(tidy.answer.status, JSON.stringify(tidy.answer.body)).toBe(200);

    expect((await world.ai('PUT', '/builder/designs/flow/Cutoff', { label: 'Cutoff', body: gives(SECRET), baseVersion: 1 })).status).toBe(200);
    const said = (action: string) => [403, `The running automation "Tidy_Up" uses this one, and it writes to records by itself or picks records to change or delete (the step "Delete the leads"). ${action}`];
    const again = await world.ai('POST', '/builder/designs/flow/Cutoff/activate', { version: 2 });
    expect([again.status, again.body.error]).toEqual(said('The person switches it on in the App Builder.'));
    for (const name of ['Cutoff', 'Between']) {
      const gone = await world.ai('POST', `/builder/designs/flow/${name}/activate`, { version: null });
      expect([gone.status, gone.body.error], name).toEqual(said('The person does this in the App Builder.'));
    }
    await good('POST', '/records/Task', { values: { Subject: 'Tidy up now' } });
    expect(await canaryNow()).toMatchObject({ LastName: SECRET });
    await off('Tidy_Up');
    expect((await world.ai('POST', '/builder/designs/flow/Cutoff/activate', { version: 2 })).status).toBe(200);
    for (const name of ['Between', 'Cutoff']) await off(name);
  });

  it('deletes nothing more through a formula that a deleting automation goes by: it stops and the person is asked', async () => {
    const field = (formula: string) => ({ type: 'Checkbox', label: 'Can go', formula });
    for (const [name, formula] of [['Goes_First__c', 'LastName = "Nobody"'], ['Can_Go__c', 'Goes_First__c']] as const) {
      const made = await world.call('POST', '/builder/fields/Lead', { name, label: name, body: { ...field(formula), label: name } });
      expect(made.status, JSON.stringify(made.body)).toBe(200);
    }
    const { name, answer } = await switchedOn(flow({ recordDeletes: [{ name: 'Step', label: 'Delete the leads', object: 'Lead', filterLogic: 'and', filters: [{ field: 'Can_Go__c', operator: 'EqualTo', value: { booleanValue: true } }] }] }), 'call');
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    for (const field of ['Can_Go__c', 'Goes_First__c']) {
      const now = await good('GET', `/builder/designs/field/Lead.${field}`);
      const send = (body: object) => world.ai('PUT', `/builder/designs/field/Lead.${field}`, { label: now.label, body, baseVersion: now.version });
      expect((await send({ ...now.body, formula: field === 'Can_Go__c' ? 'Goes_First__c' : `LastName = "${SECRET}"` })).status, field).toBe(200);
    }
    await good('POST', '/records/Task', { values: { Subject: 'Tidy up by the formula' } });
    expect(await canaryNow()).toMatchObject({ LastName: SECRET });
    const [held, ...others] = await good('GET', '/flows/waiting');
    expect([others, held.text]).toEqual([[], expect.stringContaining(`1 Lead: "${SECRET} `)]);
    expect(await good('POST', '/flows/waiting', { id: held.id, confirmed: held.confirmed, goOn: false })).toEqual([]);
    await off(name);
  });

  it('reaches no further through how a formula counts blanks and decimals, or through a formula that an automation it calls goes by', async () => {
    const made = await world.call('POST', '/builder/fields/Lead', { name: 'Small__c', label: 'Small', body: { type: 'Number', label: 'Small', formula: 'NumberOfEmployees - 1', formulaTreatBlanksAs: 'BlankAsBlank', precision: 18, scale: 2 } });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    // The automation that changes leads asks another one, and only that one goes by the field.
    const asks = await switchedOn({ label: 'Find one', processType: 'AutoLaunchedFlow', status: 'Active', start: { connector: { targetReference: 'Find' } }, variables: [{ name: 'found', dataType: 'String', isCollection: false, isInput: false, isOutput: true }], recordLookups: [{ name: 'Find', label: 'Find', object: 'Lead', filterLogic: 'and', filters: [{ field: 'Small__c', operator: 'LessThan', value: { numberValue: 0 } }], getFirstRecordOnly: true, outputAssignments: [{ field: 'Id', assignToReference: 'found' }] }] }, 'call', 'Find_One');
    expect(asks.answer.status, JSON.stringify(asks.answer.body)).toBe(200);
    const field = await good('GET', '/builder/designs/field/Lead.Small__c');
    const send = (more: object) => world.ai('POST', '/builder/designs/check', { kind: 'field', name: 'Lead.Small__c', label: 'Small', body: { ...field.body, ...more } });
    expect((await send({ formulaTreatBlanksAs: 'BlankAsZero' })).status).toBe(200);
    const { name, answer } = await switchedOn(flow({ variables: [{ name: 'found', dataType: 'String', isCollection: false, isInput: false, isOutput: false }], subflows: [{ name: 'Step', label: 'Ask', flowName: 'Find_One', outputAssignments: [{ name: 'found', assignToReference: 'found' }], connector: { targetReference: 'Gone' } }], recordUpdates: [{ name: 'Gone', label: 'Mark the lead', object: 'Lead', filterLogic: 'and', filters: [{ field: 'Id', operator: 'EqualTo', value: { elementReference: 'found' } }], inputAssignments: [{ field: 'Description', value: { stringValue: 'Marked' } }] }] }), 'call');
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    for (const more of [{ formulaTreatBlanksAs: 'BlankAsZero' }, { scale: 0 }, { formula: 'NumberOfEmployees - 100' }]) {
      const refused = await send(more);
      expect([refused.status, refused.body.error], JSON.stringify(more)).toEqual([403, `The running automation "${name}" changes records by itself, and it goes by this field. The person changes this in the App Builder.`]);
    }
    expect((await send({ inlineHelpText: 'Under one employee' })).status).toBe(200);
    for (const one of [name, 'Find_One']) await off(one);
  });

  it('does not make records go along when the one they look up to is deleted', async () => {
    const at = '/builder/designs/field/Contact.AccountId';
    const now = await good('GET', at);
    const refused = await world.ai('PUT', at, { label: now.label, body: { ...now.body, deleteConstraint: 'Cascade' }, baseVersion: now.version });
    expect([refused.status, refused.body.error]).toEqual([403, 'The lookup "Contact.AccountId" decides what is deleted together with a record or keeps it. An AI program changes neither its kind, nor its object, nor what happens when a record is deleted, and doesn\'t take it away. The person changes this in the App Builder.']);
    // The type of the field can say the same.
    expect((await world.ai('PUT', at, { label: now.label, body: { ...now.body, type: 'MasterDetail', deleteConstraint: undefined }, baseVersion: now.version })).body.error).toBe(refused.body.error);
    // One that deletes along stays as it is as well.
    await good('POST', '/builder/fields/Contact', { name: 'Goes_Along__c', label: 'Goes along', body: { type: 'Lookup', label: 'Goes along', referenceTo: 'Account', relationshipName: 'GoAlong', deleteConstraint: 'Cascade' } });
    const own = '/builder/designs/field/Contact.Goes_Along__c';
    const field = await good('GET', own);
    expect((await world.ai('PUT', own, { label: field.label, body: { ...field.body, deleteConstraint: 'SetNull' }, baseVersion: field.version })).status).toBe(403);
    expect((await world.ai('DELETE', own)).status).toBe(403);
  });

  it('stays off when the AI program restores a version or moves it in the order: only switching on puts a version into use', async () => {
    const onTask = flow({ recordCreates: [{ name: 'Step', label: 'Make a note', object: 'Account', inputAssignments: [{ field: 'Name', value: { stringValue: 'A task was made' } }] }] });
    const { name, answer } = await switchedOn(onTask);
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    const at = `/builder/designs/flow/${name}`;
    // A second version that deletes, saved and then brought back as the newest one.
    expect((await world.ai('PUT', at, { label: name, body: deletes, baseVersion: 1 })).status).toBe(200);
    expect((await world.ai('PUT', at, { label: name, body: onTask, baseVersion: 2 })).status).toBe(200);
    const restored = await world.ai('POST', `${at}/restore`, { version: 2 });
    expect([restored.status, restored.body.version, restored.body.activeVersion], JSON.stringify(restored.body).slice(0, 300)).toEqual([200, 4, 1]);
    const moved = await world.ai('PUT', '/builder/flows/triggers', { object: 'Task', changes: [{ name, version: 4, order: 5 }] });
    expect(moved.status, JSON.stringify(moved.body).slice(0, 300)).toBe(200);
    const now = await good('GET', at);
    expect(now.activeVersion).not.toBe(now.version);
    const running = await good('GET', `${at}?version=${now.activeVersion}`);
    expect(Object.keys(running.body)).toContain('recordCreates');
    expect(Object.keys(running.body)).not.toContain('recordDeletes');
    expect((await world.ai('POST', `${at}/activate`, {})).body.error).toMatch(REFUSAL);
    await good('POST', '/records/Task', { values: { Subject: 'Made by hand after the restore' } });
    expect(await canaryNow()).toMatchObject({ LastName: SECRET, Description: SECRET });
    await off(name);
  });

  it('is switched on by the AI program when it makes records, or changes only the record that started it', async () => {
    const task = { name: 'Step', label: 'Make a task', object: 'Task', inputAssignments: [{ field: 'Subject', value: { stringValue: 'Call back' } }, { field: 'WhoId', value: { elementReference: '$Record.Id' } }] };
    const onLead = { ...start, object: 'Lead' };
    const makes = await switchedOn(flow({ start: onLead, recordCreates: [task] }));
    expect(makes.answer.status, JSON.stringify(makes.answer.body)).toBe(200);
    const changes = await switchedOn(flow({ start: { ...onLead, recordTriggerType: 'Update' }, recordUpdates: [{ name: 'Step', label: 'Note it', inputReference: '$Record', inputAssignments: [{ field: 'Title', value: { stringValue: 'Seen' } }] }] }));
    expect(changes.answer.status, JSON.stringify(changes.answer.body)).toBe(200);
    for (const { name } of [makes, changes]) await off(name);
  });
});

describe('the other positions', () => {
  it('"Off" closes every route and says how to switch it on', async () => {
    await mode('off');
    for (const route of routes) {
      const answer = await world.ai(route.method, addressOf(route.path, PLACES[0]), route.method === 'GET' ? undefined : {});
      expect([`${route.method} ${route.path}`, answer.status, answer.body.error]).toEqual([`${route.method} ${route.path}`, 403, expect.stringContaining('Settings, AI connection')]);
    }
    expect((await world.call('GET', '/session')).status).toBe(200);
  });

  it('"Records too" lets it look and save, marks what it saved, and deletes nothing', async () => {
    await mode('records');
    expect((await world.ai('POST', '/query', { object: 'Lead', fields: ['Name'], filters: [{ field: 'LastName', operator: 'equals', value: SECRET }] })).body.records).toHaveLength(1);
    expect((await world.ai('GET', `/search?q=${SECRET}`)).status).toBe(200);
    expect((await world.ai('GET', '/reports/Open_Leads_by_Status')).status).toBe(200);
    expect((await world.ai('PATCH', `/records/Lead/${canary}`, { values: { Status: 'Qualified' } })).status).toBe(200);
    const { entries } = await good('GET', `/records/Lead/${canary}/history`);
    expect(entries.find((e: { field: string }) => e.field === 'Status')).toMatchObject({ to: 'Qualified', throughAi: true });
    const { userId } = await good('GET', '/session').then((s: { user: { id: string } }) => ({ userId: s.user.id }));
    const owner = await world.ai('PATCH', `/records/User/${userId}`, { values: { LastName: 'Somebody' } });
    expect([owner.status, owner.body.error]).toEqual([403, 'An AI program can\'t change the owner of this program. The person does it under Settings.']);
    for (const [method, path] of [['DELETE', `/records/Lead/${canary}`], ['PUT', '/ai'], ['DELETE', '/sample-data'], ['POST', '/data/imports'], ['GET', '/data/exports']] as const) expect((await world.ai(method, path, method === 'PUT' ? { mode: 'off' } : undefined)).status, path).toBe(403);
  });

  it('keep the plan that the AI program writes', async () => {
    await mode('build');
    expect((await world.ai('PUT', '/ai/plan', { text: '1. An object for the berths.' })).body).toEqual({ text: '1. An object for the berths.' });
    expect(await good('GET', '/ai/plan')).toEqual({ text: '1. An object for the berths.' });
    expect((await world.call('PUT', '/ai', { mode: 'everything' }, PAGE)).status).toBe(400);
  });

  it('move only when the settings page asks, which a browser says by itself', async () => {
    const asked = await world.call('PUT', '/ai', { mode: 'records' });
    expect([asked.status, asked.body.message]).toEqual([403, 'Only a page of Sales Suite does this: Settings, AI connection moves the switch, and the bell asks for a yes.']);
    expect((await world.call('PUT', '/ai', { mode: 'records' }, { origin: 'https://example.com' })).status).toBe(403);
    expect((await world.call('PUT', '/ai', { mode: 'records' }, { ...PAGE, 'x-ai': '1' })).status).toBe(403);
    expect(await good('GET', '/ai')).toMatchObject({ mode: 'build' });
    expect((await world.call('PUT', '/ai', { mode: 'records' }, { origin: `http://localhost:${PORT}` })).body).toMatchObject({ mode: 'records' });
  });
});
