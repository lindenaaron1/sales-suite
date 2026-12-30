import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as pathJoin } from 'node:path';
import type { AiKeyRow, NewInvitation, PersonRow, RolesView, RoleView } from '@sales-suite/platform/team-api';
import type { JsonObject } from '@sales-suite/platform';
import { serverWorld, type ServerWorld } from '../server/world.js';
import { join, passwordOf, proofOf, tokenOf, turnOn, Visitor, type Pass, type Seen } from './door.js';
import { idsIn, textsIn, wordsIn, type Asker, type Known } from './hunt.js';
import { ABOUT, ACROSS, amountOf, baitOf, mailOf, PEOPLE, readersOf, wordOf, type Who } from './people.js';

export const NAMES = ['lead', 'spare', 'account', 'contact', 'opportunity', 'campaign', 'member', 'task', 'done', 'cross', 'event', 'note', 'severalNote', 'email', 'boat', 'plank', 'list', 'deleted', 'document', 'version', 'loose', 'looseDocument', 'post', 'poll', 'comment', 'picture', 'import', 'export', 'map', 'calendar', 'notSent', 'aiKey', 'label', 'run'] as const;
/** The ids of what belongs to one person. */
export type Ids = Readonly<Record<(typeof NAMES)[number], string>>;

/** One person with all that is theirs, or somebody who never was: an id of each kind that nothing has. */
export interface Target {
  readonly who: Who | 'nobody';
  readonly ids: Ids;
  readonly bait: string;
  readonly mail: string;
  readonly amount: number;
  /** The names of a private list view and a private e-mail template. */
  readonly view: string;
  readonly template: string;
}

/** Everybody signed in, and nothing in the program yet. */
export interface Team {
  readonly server: ServerWorld;
  readonly as: Readonly<Record<Who, Visitor>>;
  readonly passes: Readonly<Record<Who, Pass>>;
  readonly users: Readonly<Record<Who, string>>;
  readonly roles: Readonly<Record<'Admin' | 'Manager' | 'Rep', RoleView>>;
  readonly known: Map<string, Known>;
  /** Words, tokens, codes, keys and passwords that must stand in no log. */
  readonly secrets: string[];
  /** What answers gave away so far, and what broke; empties the list. */
  leaks(): readonly string[];
  /** Gives a role other rights than it starts with; without any, those it starts with. `of`: only for the records of this object. */
  setRole(role: 'Manager' | 'Rep', change: { readonly program?: Partial<RoleView['program']>; readonly record?: Partial<RoleView['others']>; readonly of?: string }): Promise<void>;
  /** Another browser, or with a key an AI program. */
  visitor(who: Asker, key?: string): Visitor;
  close(): Promise<void>;
}

/** The team at work. `off` is switched off, with the cookies and the key from before. */
export interface TeamWorld extends Team {
  /** Each person's AI program. */
  readonly ai: Readonly<Record<Who, Visitor>>;
  readonly targets: Readonly<Record<Who, Target>>;
  readonly nobody: Target;
  /** The body of the dashboard that names an admin as the one it runs as. */
  readonly dashboard: JsonObject;
}

const PNG = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(40, 1)]);
const text = (stringValue: string) => ({ stringValue });
const given = { elementReference: 'recordId' };
const input = [{ name: 'recordId', dataType: 'String', isInput: true }];
const byId = { filterLogic: 'and', filters: [{ field: 'Id', operator: 'EqualTo', value: given }] };
const said = (fieldText: string) => [{ name: 'Said', fieldType: 'DisplayText', fieldText }];

/** Automations with screens: one lists leads, the others get, change and delete the record they are started with. */
const FLOWS: Readonly<Record<string, JsonObject>> = {
  Show_Leads: {
    processType: 'Flow', status: 'Active', start: { connector: { targetReference: 'Find' } },
    recordLookups: [{ name: 'Find', label: 'Find', object: 'Lead', getFirstRecordOnly: false, storeOutputAutomatically: true, connector: { targetReference: 'Show' } }],
    screens: [{
      name: 'Show', label: 'Show', fields: [{
        name: 'Leads', fieldType: 'ComponentInstance', extensionName: 'flowruntime:datatable', isRequired: true, storeOutputAutomatically: true,
        inputParameters: Object.entries({ label: text('Leads'), tableData: { elementReference: 'Find' }, selectionMode: text('MULTI_SELECT'), columns: text(JSON.stringify(['LastName', 'Company', 'Email'].map((apiName) => ({ apiName })))) }).map(([name, value]) => ({ name, value })),
      }],
    }],
  },
  Look_At_Record: {
    processType: 'Flow', status: 'Active', variables: input, start: { connector: { targetReference: 'Get_It' } },
    recordLookups: [{ name: 'Get_It', label: 'Get it', object: 'Lead', ...byId, getFirstRecordOnly: true, storeOutputAutomatically: true, connector: { targetReference: 'Show' } }],
    screens: [{ name: 'Show', label: 'Show', fields: said('Found: {!Get_It.LastName} {!Get_It.Company}') }],
  },
  Change_Record: {
    processType: 'Flow', status: 'Active', variables: input, start: { connector: { targetReference: 'Change_It' } },
    recordUpdates: [{ name: 'Change_It', label: 'Change it', object: 'Lead', ...byId, inputAssignments: [{ field: 'Title', value: text('Changed by an automation') }], connector: { targetReference: 'Show' } }],
    screens: [{ name: 'Show', label: 'Show', fields: said('Done') }],
  },
  Ask_Then_Change: {
    processType: 'Flow', status: 'Active', variables: input, start: { connector: { targetReference: 'Ask' } },
    screens: [{ name: 'Ask', label: 'Ask', fields: said('Sure?'), connector: { targetReference: 'Change_It' } }, { name: 'Show', label: 'Show', fields: said('Now: {!Get_It.LastName}') }],
    recordUpdates: [{ name: 'Change_It', label: 'Change it', object: 'Lead', ...byId, inputAssignments: [{ field: 'Title', value: text('Changed by an automation') }], connector: { targetReference: 'Get_It' } }],
    recordLookups: [{ name: 'Get_It', label: 'Get it', object: 'Lead', ...byId, getFirstRecordOnly: true, storeOutputAutomatically: true, connector: { targetReference: 'Show' } }],
  },
  Delete_Record: {
    processType: 'Flow', status: 'Active', variables: input, start: { connector: { targetReference: 'Delete_It' } },
    recordDeletes: [{ name: 'Delete_It', label: 'Delete it', object: 'Lead', ...byId, connector: { targetReference: 'Show' } }],
    screens: [{ name: 'Show', label: 'Show', fields: said('Done') }],
  },
};
const REPORTS: Readonly<Record<string, JsonObject>> = {
  Every_Lead: { reportType: 'LeadList', format: 'Summary', scope: 'organization', showDetails: true, columns: [{ field: 'LastName' }, { field: 'Company' }, { field: 'Email' }], groupingsDown: [{ field: 'Status', sortOrder: 'Asc' }] },
  Every_Opportunity: { reportType: 'Opportunity', format: 'Summary', scope: 'organization', showDetails: true, columns: [{ field: 'Name' }, { field: 'Amount', aggregateTypes: ['Sum'] }], groupingsDown: [{ field: 'StageName', sortOrder: 'Asc' }] },
};
const cell = (name: string, report: string, columnIndex: number, column?: string): JsonObject => ({
  columnIndex, rowIndex: 0, colSpan: 4, rowSpan: 4,
  dashboardComponent: { name, title: name, componentType: 'Metric', report, chartSummary: column ? { aggregate: 'Sum', column } : { aggregate: 'RowCount' } },
});
/** Its figures are worked out as an admin, says the design; in a team that counts for nothing. */
const dashboardOf = (runningUser: string): JsonObject => ({
  title: 'All Figures', dashboardType: 'SpecifiedUser', runningUser, gridColumns: 12, dashboardGridComponents: [cell('Leads', 'Every_Lead', 0), cell('Money', 'Every_Opportunity', 4, 'Amount')],
});

/** Saves a design and puts it into use. */
export async function design(admin: Visitor, kind: string, name: string, body: JsonObject): Promise<void> {
  const { version } = await admin.must<{ version: number }>('POST', '/builder/designs', { kind, name, label: name.replaceAll('_', ' '), body });
  await admin.must('POST', `/builder/designs/${kind}/${name}/activate`, { version });
}

/** What the admin builds: an app with an object, its details without an owner of their own, a sum that is worked out over all records, and more. */
async function build(admin: Visitor, adminId: string): Promise<void> {
  const object = (name: string, more: object = {}) => admin.must('POST', '/builder/objects', { name: `${name}__c`, label: name, pluralLabel: `${name}s`, nameField: { type: 'Text', label: `${name} Name` }, ...more });
  const field = (of: string, name: string, body: JsonObject) => admin.must('POST', `/builder/fields/${of}`, { name, label: name.replace('__c', '').replaceAll('_', ' '), body });
  await object('Boat', { allowActivities: true });
  await field('Boat__c', 'Lead__c', { type: 'Lookup', referenceTo: ['Lead'], relationshipName: 'Boats' });
  await object('Plank');
  await field('Plank__c', 'Boat__c', { type: 'MasterDetail', referenceTo: ['Boat__c'], relationshipName: 'Planks' });
  await field('Account', 'All_Money__c', { type: 'Summary', summaryForeignKey: 'Opportunity.AccountId', summaryOperation: 'sum', summarizedField: 'Opportunity.Amount' });
  await field('Lead', 'Badge__c', { type: 'Text', length: 60, unique: true });
  await design(admin, 'app', 'Harbor', { label: 'Harbor', tabs: ['standard-home', 'Boat__c'], emptyHome: true });
  for (const [name, body] of Object.entries(FLOWS)) await design(admin, 'flow', name, { label: name, ...body });
  for (const [name, body] of Object.entries(REPORTS)) await design(admin, 'report', name, { name, ...body });
  await design(admin, 'dashboard', 'All_Figures', dashboardOf(adminId));
}

const at = (hour: number) => ({ StartDateTime: `2026-12-22T${hour}:00:00.000Z`, EndDateTime: `2026-12-22T${hour + 1}:00:00.000Z` });

/** Everything of one person that they make themselves, with nothing in it that is closed to them. */
async function own(visitor: Visitor, who: Who): Promise<Omit<Ids, 'cross' | 'member' | 'import' | 'export' | 'map' | 'aiKey' | 'notSent'>> {
  const secret = wordOf('secret', who);
  const shared = wordOf('shared', who);
  const mine = wordOf('mine', who);
  const bait = baitOf(who);
  const make = async (object: string, values: object): Promise<string> => (await visitor.must<{ id: string }>('POST', `/records/${object}`, { values, allowDuplicate: true })).id;
  const account = await make('Account', { Name: `Account ${shared}`, Description: shared });
  const contact = await make('Contact', { LastName: `Contact ${shared}`, AccountId: account, Email: `${shared}@example.com` });
  const lead = await make('Lead', { LastName: `Lead ${secret}`, Company: `Company ${secret} ${bait}`, Email: mailOf(who), Phone: `(555) 555-013${PEOPLE.indexOf(who)}`, Status: 'New', Description: secret, Badge__c: bait });
  const spare = await make('Lead', { LastName: `Spare ${secret}`, Company: `Spare company ${secret}`, Status: 'New' });
  const opportunity = await make('Opportunity', { Name: `Opportunity ${secret} ${bait}`, AccountId: account, StageName: 'Qualification', CloseDate: '2026-12-30', Amount: amountOf(who) });
  const campaign = await make('Campaign', { Name: `Campaign ${secret} ${bait}` });
  const task = await make('Task', { Subject: `Task ${secret} ${bait}`, WhoId: lead, ActivityDate: '2026-12-22', Description: secret });
  const done = await make('Task', { Subject: `Done ${secret}`, WhoId: lead, Status: 'Completed', ActivityDate: '2026-12-20' });
  const event = await make('Event', { Subject: `Event ${secret} ${bait}`, WhoId: lead, Location: secret, ...at(15) });
  const note = await make('Note', { Title: `Note ${secret} ${bait}`, Body: `<p>First ${secret}</p>`, ParentId: lead });
  const severalNote = await make('Note', { Title: `Note on two ${secret}`, Body: `<p>${secret}</p>` });
  await visitor.must('PUT', `/notes/${severalNote}/records`, { recordIds: [lead, spare] });
  const picture = String((await visitor.upload(`/notes/${note}/pictures`, `${secret}.png`, PNG, {}, 'image/png')).body.src).split('/').at(-1)!;
  const boat = await make('Boat__c', { Name: `Boat ${secret} ${bait}`, Lead__c: lead });
  const plank = await make('Plank__c', { Name: `Plank ${secret}`, Boat__c: boat });
  const list = await make('ActionableList', { Name: `List ${secret}`, ObjectName: 'Lead' });
  await visitor.must('POST', `/actionable-lists/${list}/members`, { ids: [lead] });
  const deleted = await make('Lead', { LastName: `Deleted ${secret}`, Company: `Deleted company ${secret}`, Status: 'New' });
  await visitor.must('DELETE', `/records/Lead/${deleted}`);

  const { changed } = await visitor.must<{ changed: { object: string; id: string }[] }>('POST', '/emails', { relatedTo: lead, to: [mailOf(who)], subject: `E-mail ${secret}`, html: `<p>${secret}</p>` });
  const email = changed.find(({ object }) => object === 'EmailMessage')!.id;
  const file = await visitor.upload('/files', `file ${secret}.txt`, `The file of ${secret}`, { recordId: lead });
  const loose = await visitor.upload('/files', `loose ${wordOf('loose', who)}.txt`, `On nothing, ${wordOf('loose', who)}`);
  const post = await visitor.must('POST', `/feed/${lead}`, { html: `<p>Post ${secret}</p>` });
  const poll = await visitor.must('POST', `/feed/${lead}`, { html: `<p>Poll ${secret}</p>`, type: 'poll', pollChoices: [`Yes ${secret}`, `No ${secret}`] });
  const withComment = await visitor.must('POST', `/feed/posts/${post.id}/comments`, { html: `<p>Comment ${secret}</p>` });
  await visitor.must('PUT', '/labels', { recordIds: [task], labelIds: [], newLabels: [`Label ${mine}`], replace: false });

  await visitor.must('PUT', '/settings', { key: 'made-up-setting', value: mine });
  await visitor.must('PUT', '/favorites', { favorites: [{ id: 'f1', label: `Favorite ${mine}`, kind: 'Lead', href: `/sales/r/Lead/${lead}/view`, icon: '' }] });
  await visitor.must('PUT', '/ai/plan', { text: `Plan ${mine}` });
  await visitor.must('POST', '/lists/Lead', { label: `View ${mine}`, name: viewOf(who), shared: false, body: { filterScope: 'Everything', columns: ['LastName', 'Company'], filters: [{ field: 'Company', operation: 'contains', value: bait }], booleanFilter: null } });
  const template = await visitor.must('POST', '/email-templates', { name: `Template ${mine}`, subject: mine, html: `<p>${mine}</p>`, shared: false });
  templates.set(who, String(template.id));
  const calendars = await visitor.must<{ own: { id: number }[] }>('POST', '/calendars', { name: `Calendar ${mine}`, object: 'Opportunity', startField: 'CloseDate', nameField: 'Name' });
  for (const id of [lead, opportunity]) await visitor.must('PUT', `/following/${id}`, {});
  await visitor.must('PUT', `/intelligence/Lead/${lead}/important`, { important: true });
  for (const path of [`/pages/record/Lead/${lead}`, `/pages/record/Opportunity/${opportunity}`, `/notes/${note}`]) await visitor.must('GET', path);
  // A history of a field, and a second version of the note.
  await visitor.must('PATCH', `/records/Lead/${lead}`, { values: { Status: 'Working', Rating: 'Hot', Description: `${secret} again` } });
  await visitor.must('PATCH', `/records/Note/${note}`, { values: { Body: `<p>Second ${secret}</p>` } });
  const { runId } = await visitor.must('POST', '/flows/Look_At_Record/start', { recordId: lead });
  const label = await visitor.must('POST', '/query', { object: 'UserDefinedLabel', fields: ['Name'], filters: [{ field: 'Name', operator: 'contains', value: mine }] });
  return {
    lead, spare, account, contact, opportunity, campaign, task, done, event, note, severalNote, picture, boat, plank, list, deleted, email, document: file.body.documentId, version: file.body.id, loose: loose.body.id, looseDocument: loose.body.documentId,
    post: post.id, poll: poll.id, comment: withComment.comments[0].id, calendar: String(calendars.own.at(-1)!.id), label: label.records[0]?.id ?? '', run: runId,
  };
}

const templates = new Map<Who, string>();
const viewOf = (who: Who | 'nobody'): string => `Hidden_${who}`;

/** An import and an export in the name of one person. */
async function moved(server: ServerWorld, visitor: Visitor, who: Who): Promise<Pick<Ids, 'import' | 'export' | 'map'>> {
  const mine = wordOf('mine', who);
  const sent = await visitor.upload('/data/imports', `import ${mine}.csv`, `Last Name,Company\r\n${mine},${mine}`, { object: 'Lead' });
  if (sent.status !== 200) throw new Error(`The import of ${who} gave ${sent.status}: ${sent.bytes}`);
  const mapping = [{ column: 'Last Name', field: 'LastName' }, { column: 'Company', field: 'Company' }];
  await visitor.must('PUT', `/data/imports/${sent.body.id}/plan`, { object: 'Lead', mode: 'insert', mapping });
  await visitor.must('POST', `/data/imports/${sent.body.id}/preview`, {});
  await server.core.data.imports.finished(sent.body.id);
  const map = await visitor.must('PUT', '/data/import-maps', { object: 'Lead', name: `Map ${wordOf('shared', who)}`, mapping });
  const file = await visitor.must('POST', '/data/exports', { source: { list: { object: 'Lead', name: viewOf(who) } }, format: 'csv', columns: 'visible' });
  await server.core.data.exports.finished(file.id);
  return { import: sent.body.id, export: file.id, map: map.id };
}

/** An id of the same kind that nothing has: the same start, so that the server knows the object, and an end that was never given out. */
function neverWas(id: string): string {
  if (/^\d+$/.test(id)) return '987654321';
  if (id.includes('-')) return '00000000-0000-4000-8000-0000deadbeef';
  if (/^[0-9a-f]{24,}$/.test(id)) return '0'.repeat(id.length);
  return `${id.slice(0, 3)}${'zZ9'.repeat(5)}`.slice(0, id.length);
}

/** What the window program of this computer sends along to be believed. */
export const DESKTOP_TOKEN = 'made-up-desktop-token-0123456789';

/** Turns the team on and lets everybody join. The program is one that was installed on this computer, but no door to the network is opened here. */
export async function newTeam(): Promise<Team> {
  const folder = mkdtempSync(pathJoin(tmpdir(), 'team-world-'));
  const door = () => ({ port: null, addresses: [], open: async () => null, close: async () => undefined });
  const server = await serverWorld({
    app: { shutdown: { token: DESKTOP_TOKEN, stop: () => undefined } },
    // Hashes that cost little: there are many sign-ins here.
    core: { dataFolder: folder, passwords: { cost: 10 }, office: { canTurnOn: true, computerName: 'FRONT-DESK', windows: null, door } },
  });
  const faults: string[] = [];
  const known = new Map<string, Known>();
  const secrets: string[] = [];
  /** Looks over the shoulder of everybody: an answer with something of others in it is a fault, whatever was asked. */
  const watch = ({ by, method, path, sent, answer }: Seen): void => {
    const place = `${by}: ${method} ${path}`;
    if (answer.status >= 500) faults.push(`${place} broke with ${answer.status}: ${answer.bytes.toString('utf8').slice(0, 200)}`);
    const text = textsIn(answer.bytes, answer.headers);
    const allowed = new Set([...(sent.match(/[A-Za-z0-9-]{18,36}/g) ?? [])]);
    const found = [...wordsIn(text, by), ...idsIn(text, by, known, allowed)];
    if (found.length > 0) faults.push(`${place} (${answer.status}) shows ${found.join(', ')}`);
  };
  const visitor = (who: Asker, key: string | null = null): Visitor => Object.assign(new Visitor(server, who, key), { watch });

  const admin = visitor('admin');
  const pass = (await turnOn(server, admin, { name: `${ABOUT.admin.firstName} ${ABOUT.admin.lastName}`, loginName: 'ada.moor', password: passwordOf('admin') }));
  const views = await admin.must<RolesView>('GET', '/team/roles');
  const roleOf = (words: RegExp): RoleView => {
    const role = views.roles.find(({ label }) => words.test(label));
    if (!role) throw new Error(`No role is called ${words}.`);
    return role;
  };
  const roles = { Admin: views.roles.find((role) => role.admin)!, Manager: roleOf(/manager/i), Rep: roleOf(/rep/i) };
  const setRole: Team['setRole'] = async (role, { program, record, of }) => {
    const now = roles[role];
    // Without "see" there is nothing else either.
    const none = record?.see === false ? { see: false, create: false, edit: false, delete: false, import: false, export: false } : {};
    const all = (rights: RoleView['others']): RoleView['others'] => ({ ...rights, ...record, ...none });
    await admin.must('PUT', `/team/roles/${now.id}`, {
      objects: of ? { ...now.objects, [of]: all(now.objects[of] ?? now.others) } : Object.fromEntries(Object.entries(now.objects).map(([name, rights]) => [name, all(rights)])), others: of ? now.others : all(now.others), program: { ...now.program, ...program },
      // What a role may do is changed with the admin's password and a code, unless they typed one a moment ago.
      ...proofOf(server, pass),
    });
  };

  const as = { admin } as Record<Who, Visitor>;
  const passes = { admin: pass } as Record<Who, Pass>;
  const users = {} as Record<Who, string>;
  users.admin = (await admin.must<readonly PersonRow[]>('GET', '/team/people'))[0]!.id;
  for (const who of PEOPLE.filter((p) => p !== 'admin')) {
    const { firstName, lastName, role, manager } = ABOUT[who];
    const invitation = await admin.must<NewInvitation>('POST', '/team/people', {
      firstName, lastName, loginName: `${firstName}.${lastName}`.toLowerCase(), email: `${firstName}.${lastName}@example.com`.toLowerCase(), title: role, phone: '', role: roles[role].id, managerId: manager && users[manager], apps: null, ...proofOf(server, pass),
    });
    users[who] = invitation.person.id;
    as[who] = visitor(who);
    passes[who] = await join(server, as[who], invitation, passwordOf(who));
    secrets.push(invitation.text, (await tokenOf(visitor('stranger'), invitation.text).then(({ token }) => token, () => invitation.text)));
  }
  for (const who of PEOPLE) secrets.push(passes[who].password, passes[who].secret, ...passes[who].recovery, ...as[who].cookies);
  return { server, as, passes, users, roles, known, secrets, setRole, visitor: (who, key) => visitor(who, key ?? null), leaks: () => faults.splice(0), close: async () => { await server.close(); rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); } };
}

/** A team with everything in it that a person can have. */
export async function teamWorld(): Promise<TeamWorld> {
  const team = await newTeam();
  const { server, as, users, known, secrets, setRole, visitor } = team;
  const { admin } = as;
  await build(admin, users.admin);
  // For what a rep has no right to at the start: an import and an export of their own that others then try to open.
  await setRole('Rep', { record: { import: true, export: true } });
  const made = {} as Record<Who, Omit<Ids, 'cross' | 'member' | 'aiKey' | 'notSent'>>;
  await Promise.all(PEOPLE.map(async (who) => { made[who] = { ...await own(as[who], who), ...await moved(server, as[who], who) }; }));

  const ai = {} as Record<Who, Visitor>;
  const targets = {} as Record<Who, Target>;
  const system = server.core.systemContext('migration');
  const create = async (object: string, values: JsonObject): Promise<string> => (await server.core.platform.records.create(system, object, values as never)).id;
  for (const who of PEOPLE) {
    const { key, row } = await as[who].must<{ key: string; row: AiKeyRow }>('POST', '/team/ai-keys', { label: `Key ${wordOf('mine', who)}`, ...proofOf(server, team.passes[who]) });
    await as[who].must('PUT', '/ai', { mode: 'records' });
    ai[who] = visitor(who, key);
    secrets.push(key);
    // Two that nobody can make on a page: a task of a person about a lead that is closed to them, and their opportunity in a closed campaign.
    const over = ACROSS[who];
    const cross = await create('Task', { Subject: `Across ${wordOf('across', who)}`, WhoId: made[over].lead, OwnerId: users[who], ActivityDate: '2026-12-23' });
    await server.core.platform.records.update(system, 'Opportunity', made[who].opportunity, { CampaignId: made[over].campaign });
    const member = await create('CampaignMember', { CampaignId: made[who].campaign, LeadId: made[who].lead });
    const { items } = await admin.must<{ items: { id: string }[] }>('GET', `/not-sent?record=${made[who].lead}`);
    targets[who] = { who, ids: { ...made[who], cross, member, aiKey: row.id, notSent: String(items[0]?.id ?? '') }, bait: baitOf(who), mail: mailOf(who), amount: amountOf(who), view: viewOf(who), template: templates.get(who)! };
  }
  register(known, targets);
  await setRole('Rep', {});

  await admin.must('PATCH', `/team/people/${users.a2}`, { apps: ['Sales'] });
  await admin.must('POST', `/team/people/${users.off}/off`, { giveTo: null });
  const nobody: Target = {
    who: 'nobody', ids: Object.fromEntries(NAMES.map((name) => [name, neverWas(targets.b2.ids[name])])) as unknown as Ids, bait: baitOf('nobody'), mail: mailOf('nobody'), amount: 73_999_999, view: viewOf('nobody'), template: `${targets.b2.template.slice(0, 3)}_nobody`,
  };
  return { ...team, ai, targets, nobody, dashboard: dashboardOf(users.admin) };
}

const NOT_RECORDS = new Set<string>(['calendar', 'notSent', 'picture', 'label', 'run']);

function register(known: Map<string, Known>, targets: Readonly<Record<Who, Target>>): void {
  for (const who of PEOPLE) {
    for (const name of NAMES) {
      const id = targets[who].ids[name];
      if (id === '' || NOT_RECORDS.has(name)) continue;
      const shared = name === 'account' || name === 'contact' || name === 'map';
      const kind = shared ? 'shared' : ['import', 'export', 'aiKey'].includes(name) ? 'mine' : name === 'cross' ? 'across' : name.startsWith('loose') ? 'loose' : 'secret';
      const pointedAt = name === 'lead' || name === 'campaign' ? PEOPLE.filter((p) => ACROSS[p] === who).flatMap((p) => [...readersOf('across', p)]) : [];
      known.set(id, { what: `${name} of ${who}`, readers: readersOf(kind, who), editors: readersOf(shared && name !== 'map' ? 'secret' : kind, who), mayHaveId: new Set(pointedAt) });
    }
  }
}

