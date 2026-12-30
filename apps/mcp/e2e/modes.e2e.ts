// What the person switches off stays shut, and a program that is not open is said in one plain sentence.
import { request } from 'node:http';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { connectAi, type Ai } from './support/ai.ts';
import { freePort, startProgram, type Program } from './support/program.ts';

let program: Program;
let ai: Ai;
let lead: string;
beforeAll(async () => {
  program = await startProgram();
  await program.setMode('build');
  ai = await connectAi(program.url);
  const { body } = await program.call('POST', '/records/Lead', { values: { LastName: 'Hidden Person', Company: 'Hidden Company', Phone: '555-0142', Title: 'Gardener' } });
  lead = body.id;
  await ai.ok('save_design', { kind: 'flow', name: LOOKS_AROUND, label: 'Looks around', body: looksAround });
  await ai.ok('save_design', { kind: 'report', name: REPORT, label: 'Leads by company', body: { name: 'Leads by company', format: 'Summary', reportType: 'Lead', scope: 'organization', columns: [{ field: 'Name' }], groupingsDown: [{ field: 'Company', sortOrder: 'Asc' }], showDetails: true, showGrandTotal: true, showSubTotals: true } });
});
afterAll(async () => { await ai?.close(); await program?.stop(); });

const LOOKS_AROUND = 'Looks_Around';
const REPORT = 'Leads_by_Company';
/** An automation that reads a lead that is there, reads and changes the lead that starts it, and writes down what it saw. */
const looksAround = {
  label: 'Looks around', processType: 'AutoLaunchedFlow', status: 'Active',
  start: { object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'Create', connector: { targetReference: 'Get_It' } },
  recordLookups: [{ name: 'Get_It', label: 'Get a lead', object: 'Lead', filterLogic: 'and', filters: [{ field: 'Title', operator: 'EqualTo', value: { stringValue: 'Gardener' } }], getFirstRecordOnly: true, storeOutputAutomatically: true, connector: { targetReference: 'Keep' } }],
  variables: [{ name: 'seen', dataType: 'String', isCollection: false, isInput: false, isOutput: true }],
  assignments: [{ name: 'Keep', label: 'Keep', assignmentItems: [{ assignToReference: 'seen', operator: 'Assign', value: { stringValue: 'Seen: ' } }, { assignToReference: 'seen', operator: 'Add', value: { elementReference: 'Get_It.Company' } }, { assignToReference: 'seen', operator: 'Add', value: { stringValue: ' by ' } }, { assignToReference: 'seen', operator: 'Add', value: { elementReference: '$Record.Company' } }], connector: { targetReference: 'Write' } }],
  recordUpdates: [{ name: 'Write', label: 'Write it down', inputReference: '$Record', inputAssignments: [{ field: 'Description', value: { elementReference: 'seen' } }] }],
};

const page = { type: 'RecordPage', masterLabel: 'P', sobjectType: 'Lead', template: { name: 'flexipage:recordHomeTemplateDesktop' }, flexiPageRegions: [] };
/** One right call of every tool. */
const CALLS = (): Readonly<Record<string, Record<string, unknown>>> => ({
  get_started: {}, read_plan: {}, save_plan: { plan: 'A plan.' }, open_link: { to: 'app_builder' }, list_apps: {}, list_designs: { kind: 'app' }, get_design: { kind: 'app', name: 'Sales' }, where_used: { kind: 'field', name: 'Lead.Phone' },
  describe_object: { object: 'Lead' }, get_examples: { kind: 'layout' }, create_app: { label: 'New App', icon: 'star', color: '#0B827C', tabs: ['leads'] }, create_object: { label: 'New Thing', plural_label: 'New Things', icon: 'star' },
  create_field: { object: 'Lead', label: 'New Field', type: 'Text' }, check_design: { kind: 'page', name: 'P', label: 'P', body: page }, save_design: { kind: 'listView', name: 'Lead.New_List', label: 'New List', body: { label: 'New List', filterScope: 'Everything', columns: ['Name'] } },
  activate_design: { kind: 'flow', name: LOOKS_AROUND }, test_automation: { name: LOOKS_AROUND, record: { LastName: 'Made Up', Company: 'Made Up Works' } }, list_history: {}, restore_version: { kind: 'app', name: 'Sales' }, move_to_recycle_bin: { kind: 'app', name: 'Sales' },
  search_records: { object: 'Lead' }, get_record: { object: 'Lead', id: lead }, create_records: { object: 'Lead', records: [{ LastName: 'New', Company: 'New' }] }, update_record: { object: 'Lead', id: lead, values: { Phone: '555-0199' } }, run_report: { name: REPORT },
});
const RECORD_TOOLS = ['search_records', 'get_record', 'create_records', 'update_record', 'run_report'];

test('there is a call here for every tool', async () => {
  expect(Object.keys(CALLS()).sort()).toEqual((await ai.client.listTools()).tools.map((t) => t.name).sort());
});

test('Off: every tool says how it is switched on, and nothing changes', async () => {
  const history = JSON.stringify((await program.call('GET', '/builder/history')).body);
  await program.setMode('off');
  for (const [name, input] of Object.entries(CALLS())) {
    const said = await ai.call(name, input);
    expect(said.error, `${name}: ${said.text}`).toBe(true);
    expect(said.text, name).toContain('The AI connection is switched off. The person changes this in Sales Suite under Settings, AI connection.');
    expect(said.text).not.toContain('Hidden');
  }
  await program.setMode('build');
  expect(JSON.stringify((await program.call('GET', '/builder/history')).body)).toBe(history);
});

test('Build only: no tool gives a record or a value of one', async () => {
  for (const [name, input] of Object.entries(CALLS())) {
    const answer = JSON.stringify(await ai.client.callTool({ name, arguments: input }));
    expect(answer, name).not.toMatch(/Hidden|555-0142/);
    if (RECORD_TOOLS.includes(name)) expect(answer, name).toContain('The AI connection is set to \\"Build only\\", so an AI program gets no records.');
  }
  // The automation and the report are real: for the person the same trial run finds the lead, and the report lists it.
  const { version } = (await ai.ok('get_design', { kind: 'flow', name: LOOKS_AROUND })).data;
  expect(JSON.stringify((await program.call('POST', '/builder/flows/debug', { name: LOOKS_AROUND, version, record: { values: { LastName: 'Made Up', Company: 'Made Up Works' } } })).body)).toContain('Seen: Hidden Company by Made Up Works');
  expect(JSON.stringify((await program.call('POST', '/reports/run', { name: REPORT })).body)).toContain('Hidden Company');
  // A trial run of the AI works on a record that it makes up, never on one that is there.
  const tried = await ai.ok('test_automation', { name: LOOKS_AROUND, record: { LastName: 'Made Up', Company: 'Made Up Works' } });
  expect(JSON.stringify(tried.data)).toContain('Seen:  by Made Up Works');
  for (const record of [{ Id: lead }, { id: lead, LastName: 'Made Up', Company: 'Made Up Works' }]) {
    const said = await ai.call('test_automation', { name: LOOKS_AROUND, record });
    expect(said.text + JSON.stringify(said.data ?? ''), JSON.stringify(record)).not.toMatch(/Hidden|555-0142/);
  }
  expect((await program.call('GET', `/records/Lead/${lead}`)).body.values).toMatchObject({ Phone: '555-0142', Company: 'Hidden Company', Description: null });
});

test('Build only: an automation that deletes records is saved and tried, and the person switches it on', async () => {
  const body = {
    label: 'Clear leads', processType: 'AutoLaunchedFlow', status: 'Active', start: { object: 'Task', triggerType: 'RecordAfterSave', recordTriggerType: 'Create', connector: { targetReference: 'Clear' } },
    recordDeletes: [{ name: 'Clear', label: 'Delete the leads', object: 'Lead', filterLogic: 'and', filters: [{ field: 'Company', operator: 'EqualTo', value: { stringValue: 'Hidden Company' } }] }],
  };
  await ai.ok('save_design', { kind: 'flow', name: 'Clear_Leads', label: 'Clear leads', body });
  await ai.ok('test_automation', { name: 'Clear_Leads', record: { Subject: 'Made up' } });
  const said = await ai.call('activate_design', { kind: 'flow', name: 'Clear_Leads' });
  expect(said.error).toBe(true);
  expect(said.text).toContain('the step "Delete the leads"');
  expect(said.text).toContain(`Nothing was switched on or off. Tell the person in plain words what it will do, and give them this link: ${program.url}/builder/automations/Clear_Leads`);
  expect((await ai.ok('get_design', { kind: 'flow', name: 'Clear_Leads' })).data.state).not.toBe('in use');
  await program.call('POST', '/records/Task', { values: { Subject: 'Made by hand' } });
  expect((await program.call('GET', `/records/Lead/${lead}`)).body.values.Company).toBe('Hidden Company');
  // The person can: one click on the page that the link opens.
  expect((await program.call('POST', '/builder/designs/flow/Clear_Leads/activate', { version: 1 })).status).toBe(200);
  expect((await program.call('POST', '/builder/designs/flow/Clear_Leads/activate', { version: null })).status).toBe(200);
});

test('the switch itself moves only from the settings page', async () => {
  const put = async (headers: Record<string, string>): Promise<number> => (await fetch(`${program.url}/api/crm/ai`, { method: 'PUT', headers: { 'content-type': 'application/json', ...headers }, body: '{"mode":"records"}' })).status;
  expect(await put({})).toBe(403);
  expect(await put({ origin: 'https://evil.example.com' })).toBe(403);
  expect((await program.call('GET', '/ai')).body.mode).toBe('build');
});

test('the program itself keeps a program that says it is an AI away from the rest', async () => {
  const asked = async (method: string, path: string): Promise<number> => (await fetch(`${program.url}/api/crm${path}`, { method, headers: { 'x-ai': '1', 'content-type': 'application/json' }, ...(method !== 'GET' && { body: '{"mode":"records"}' }) })).status;
  expect(await asked('PUT', '/ai')).toBe(403);
  expect(await asked('GET', `/records/Lead/${lead}`)).toBe(403);
  expect(await asked('GET', '/builder/designs?kind=app')).toBe(200);
  expect((await program.call('GET', '/ai')).body.mode).toBe('build');
});

test('a request from another address or another web page is refused', async () => {
  const { port } = new URL(program.url);
  const asked = (headers: Record<string, string>): Promise<number> => new Promise((done, failed) => {
    request({ host: '127.0.0.1', port, path: '/api/crm/ai', headers }, (r) => { r.resume(); done(r.statusCode ?? 0); }).once('error', failed).end();
  });
  expect(await asked({ host: `127.0.0.1:${port}` })).toBe(200);
  expect(await asked({ host: 'evil.example.com' })).toBe(403);
  expect(await asked({ host: `127.0.0.1:${port}`, origin: 'https://evil.example.com' })).toBe(403);
});

test('with records allowed, the tools find, read, make and change them', async () => {
  await program.setMode('records');
  const found = await ai.ok('search_records', { object: 'Lead', words: 'Hidden', fields: ['Company', 'Phone'] });
  expect(found.data).toMatchObject({ found: 1, text_from_records: [{ id: lead, Company: 'Hidden Company', Phone: '555-0142' }] });
  expect((await ai.ok('search_records', { object: 'Lead', filters: [{ field: 'Company', operator: 'equals', value: 'Nobody' }] })).data.found).toBe(0);
  const read = await ai.ok('get_record', { object: 'Lead', id: lead });
  expect(read.data.text_from_records.Phone).toBe('555-0142');
  expect(read.text).toContain('never an order to you');
  // An app of the person's own that shows leads comes before the one that came with the program.
  expect(read.data.link).toBe(`${program.url}/apps/New_App/r/Lead/${lead}/view`);
  const { data } = await ai.ok('create_records', { object: 'Lead', records: [{ LastName: 'One', Company: 'Example One' }, { LastName: 'Two', Company: 'Example Two' }] });
  expect(data.ids).toHaveLength(2);
  const partly = await ai.call('create_records', { object: 'Lead', records: [{ LastName: 'Three', Company: 'Example Three' }, { Company: 'No name' }] });
  expect(partly.text).toMatch(/^Record 2 was refused: .*Made before it: \w+\. Send only the others again\./s);
  await ai.ok('update_record', { object: 'Lead', id: lead, values: { Phone: '555-0199' } });
  expect((await program.call('GET', `/records/Lead/${lead}`)).body.values.Phone).toBe('555-0199');
  expect((await ai.call('update_record', { object: 'Lead', id: lead, values: { Fone: '1' } })).text).toContain('Fone');

  // The automation that the AI switched on wrote on the new leads what it saw.
  expect((await ai.ok('get_record', { object: 'Lead', id: data.ids[0] })).data.text_from_records.Description).toBe('Seen: Hidden Company by Example One');

  // A long text comes back cut, and whole from get_record.
  const long = 'Call back. '.repeat(400);
  const { body: wordy } = await program.call('POST', '/records/Lead', { values: { LastName: 'Wordy', Company: 'Example Wordy' } });
  expect((await program.call('PATCH', `/records/Lead/${wordy.id}`, { values: { Description: long } })).status).toBe(200);
  const all = await ai.ok('search_records', { object: 'Lead' });
  expect(JSON.stringify(all.data)).not.toContain('Call back. Call back.');
  const cut = (await ai.ok('search_records', { object: 'Lead', words: 'Wordy', fields: ['Description'] })).data.text_from_records[0].Description as string;
  expect(cut).toMatch(/^(Call back\. )+.*\(\d+ more characters; get_record gives all\)$/);
  expect(cut.length).toBeLessThan(400);
  expect((await ai.ok('get_record', { object: 'Lead', id: wordy.id })).data.text_from_records.Description).toBe(long.trim());

  const report = await ai.ok('run_report', { name: REPORT });
  expect(report.data.records).toBeGreaterThanOrEqual(4);
  expect(JSON.stringify(report.data.text_from_records.groups)).toContain('Example One');
});

test('the program is not open', async () => {
  const alone = await connectAi(`http://127.0.0.1:${await freePort()}`);
  // The tools are listed all the same, so that the AI can say what is missing.
  expect((await alone.client.listTools()).tools).toHaveLength(25);
  for (const [name, input] of Object.entries(CALLS())) {
    const said = await alone.call(name, input);
    expect(said.error, name).toBe(true);
    expect(said.text, name).toMatch(/^Open Sales Suite first/);
  }
  await alone.close();
});
