import type { Route } from '@playwright/test';
import type { SessionView } from '../../../packages/platform/src/api';
import {
  type AfterRestoreView, type EarlierPerson, PROGRAM_RIGHTS, RECORD_RIGHTS, type AiKeyRow, type InvitationView, type LogLineView, type NewInvitation, type OfficeView, type PersonRow, type RolesView, type RoleView, type SessionRow, type Sharing, type TeamMode,
  type TeamState, type ThisComputerView, type TurnsView,
} from '../../../packages/platform/src/team-api';
import { inDatabase } from '../support/server';
import { expect, test as base, type Page, type Program } from '../support/test';

// The screens of a team, tried without the server's part of it: the records come from the real program, and everything
// about people, sign-in and rights is answered here, in the form of team-api.ts. That the server keeps to it, and lets
// nobody see too much, is tried by the tests of the server.

export const PASSWORD = 'violet tractor river lamp';
export const CODE = '123456';
/** Ten, each of four groups of six. */
export const CODES = Array.from({ length: 10 }, (_, i) => ['K7PQ2M', 'W3RT8N', 'H6ZD5V', `P9FK${'ABCDEFGHJK'[i]!}S`].join('-'));
/** The sentences of the server. */
export const NOT_RIGHT = "The name or the password isn't right.";
export const CODE_NOT_RIGHT = "This code isn't right. If this keeps happening, check that the time on your phone and on the main computer is right.";
export const PASSWORD_NOT_RIGHT = "The password isn't right.";
export const TOO_MANY = 'Too many tries that were not right. Wait a little, then try again.';
/** What the main computer says about itself while its door waits for an admin, and after. */
export const FROM_BACKUP_ASK = 'The data of this team came to this computer in a backup, or from another computer. The door for the other computers stays shut until an admin says here that this is the main computer of the team now. Do that only when the old main computer stays off for good: two main computers would each keep a part of your work.';
export const FROM_BACKUP = "The data of this team came to this computer in a backup. The other computers don't know this computer yet: copy the text for joining and give it to everybody. Each of them chooses File, Leave the team, and then File, Join a team.";
export const OTHER_NETWORK = 'This computer is in another network than the one of your office, so the door for the other computers stays shut. If this is your office network too, an admin says so here: "This is our office network".';
export const SAME_COMPUTER_ASK = 'What this computer remembered about its office was lost: the file is empty or damaged, as after a power cut. The door for the other computers stays shut until an admin says here whether this is still the main computer it always was. Say yes only when the data of this team was not brought here from another computer.';
const WHICH_NETWORK = 'This computer is in more than one network that waits for your word. Say which one is a network of your office.';
export const AT_THE_MAIN_COMPUTER = 'This is done at the main computer of the team itself.';
export const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

interface Asked { readonly method: string; readonly path: string; readonly body: Record<string, unknown> }
interface Said { readonly status?: number; readonly body: unknown; readonly headers?: Record<string, string> }
/** What the program of a joined computer answers by itself for the main computer. */
export const ASLEEP = 'FRONT-DESK does not answer. It may be switched off or asleep.';
const NO_INVITATION = "This invitation can't be used. It was used already, is too old, or was replaced by a newer one. Ask an admin for a new one.";
/** The text for "Join a team…", in lines of 72 as the program makes it. */
const connection = (body: string): string => `SalesSuiteTeam1/${body.repeat(90)}/0a1b2c3d/end`.replace(/(.{72})/g, '$1\n');
export const NO_OPEN_INVITATION = 'This person has no open invitation: it was used already, or it is over.';
const refuse = (status: number, message: string, more: object = {}): Said => ({ status, body: { message, ...more } });
const DAY = 24 * 3600_000;
const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();
const AUTHENTICATOR = { address: `otpauth://totp/Sales%20Suite:ann%40example.com?secret=${SECRET}&issuer=Sales%20Suite`, secret: SECRET };
export const NOT_STARTED = 'Turning team mode on was not started, or it took too long. Start it again.';
const NOBODY: PersonRow = {
  id: '', firstName: '', lastName: '', loginName: '', email: '', title: '', phone: '', role: 'rep', managerId: null, apps: null, state: 'active', hasAuthenticator: true, lastSeenAt: null, invitedUntil: null, records: 0,
};
export const ANN = 'Ann Lee';
/** Ids of people as the program writes them; the first person is the program's own. */
export const MARA = '005maraQuist000000';
export const BEN = '005benCarver000000';
export const ZOE = '005zoeVarga0000000';
export const OLD = '005kurtBlom0000000';

const session = (id: string, device: string, address: string, current = false): SessionRow => ({ id, device, address, startedAt: ago(3 * DAY), lastSeenAt: ago(current ? 0 : 2 * 3600_000), current });
const rights = (list: readonly string[]): RoleView['others'] => Object.fromEntries(RECORD_RIGHTS.map((r) => [r, list.includes(r)])) as unknown as RoleView['others'];
/** The server keeps the names of objects in small letters. */
const smallNames = (objects: RoleView['objects']): RoleView['objects'] => Object.fromEntries(Object.entries(objects).map(([name, held]) => [name.toLowerCase(), held]));
const program = (list: readonly string[]): RoleView['program'] => Object.fromEntries(PROGRAM_RIGHTS.map((r) => [r, list.includes(r)])) as unknown as RoleView['program'];

export class World {
  mode: TeamMode = 'office';
  step: TeamState['step'] = 'in';
  team: string | null = 'Harbor Supplies';
  /** The main computer: `off` gives no answer, `asleep` is what the joining program says for it. */
  main: 'on' | 'off' | 'asleep' = 'on';
  /** What the door of this computer says about its own files, for the AI. Null: nothing. */
  here: { readonly node: string; readonly script: string } | null = { node: 'C:\\Sales Suite\\node.exe', script: 'C:\\Sales Suite\\mcp.mjs' };
  /** What the person may do; an admin may do everything. */
  permissions: readonly string[] = ['users.manage'];
  can: Partial<SessionView['can']> = {};
  /** The apps of the person by name. Null: every one. */
  apps: readonly string[] | null = null;
  /** What the server wants typed again before what only the person may do. Empty: nothing. */
  proof: readonly ('password' | 'code')[] = [];
  /** Who was in a team that was turned off. */
  earlier: EarlierPerson[] = [];
  /** A backup was restored, and no admin has looked at the people since. */
  restored = false;
  /** Turning team mode on: the name of the team, once the form was right, and whether the app was. */
  private starting: { readonly team: string; readonly ready: boolean } | null = null;
  /** Settings of the whole team. */
  settings: Record<string, string | number> = { 'sign-out-after-minutes': 30 };
  wrongTries = 0;
  /** From this many wrong tries on, the next one has to wait. */
  waitSeconds = 0;
  invitations = new Map<string, InvitationView>();
  accepted = '';
  codes = [...CODES];
  people: PersonRow[] = [];
  below: readonly string[] = [MARA, BEN];
  sharing: Record<string, Sharing> = {};
  roles: RoleView[] = [
    { id: 'admin', label: 'Admin', description: 'Sees and does everything, and sets up the team.', admin: true, objects: {}, others: rights(RECORD_RIGHTS), program: program(PROGRAM_RIGHTS) },
    { id: 'manager', label: 'Manager', description: 'Works with their own records and those of their team, gives records to others, imports and exports.', admin: false, objects: {}, others: rights(RECORD_RIGHTS), program: program(['reports', 'transfer']) },
    { id: 'rep', label: 'Rep', description: 'Works with their own records.', admin: false, objects: { lead: rights(['see', 'create', 'edit']) }, others: rights(['see', 'create', 'edit', 'delete']), program: program(['reports']) },
  ];
  turns: TurnsView = { people: [MARA, BEN], newOnes: false, next: BEN };
  sessions: SessionRow[] = [session('s1', 'Chrome on Windows', '192.0.2.10', true), session('s2', 'The Sales Suite program on RECEPTION', '192.0.2.11'), session('s3', 'Safari on a Mac', '192.0.2.12')];
  keys: AiKeyRow[] = [];
  lines: LogLineView[] = [];
  office: OfficeView = {
    mode: 'office', canTurnOn: true, computerName: 'FRONT-DESK', reachable: true, problem: null, keepAwake: false, backup: { folder: null, hour: 18, keep: 14, last: null },
    computers: [{ name: 'RECEPTION', address: '192.0.2.11', lastSeenAt: ago(60_000) }, { name: 'WAREHOUSE-2', address: '192.0.2.14', lastSeenAt: ago(2 * DAY) }],
  };
  /** How often an admin made a new connection, or said that this is the main computer now: the text for joining is another one each time. */
  connections = 0;
  /** Changes what the program answered about records, such as the name of an account that the person may not open. */
  rewrite: ((text: string, path: string, method: string) => string) | null = null;
  readonly asked: Asked[] = [];
  me!: SessionView['user'];
  private objects: SessionView['objects'] = [];

  constructor(readonly page: Page, readonly program: Program) {}

  async start(): Promise<void> {
    let { user } = await this.program.call<SessionView>('GET', '/session');
    if (user.name !== ANN) await this.program.call('PATCH', `/records/User/${user.id}`, { values: { FirstName: 'Ann', LastName: 'Lee', Email: 'ann@example.com' } });
    const found = await this.program.call<SessionView>('GET', '/session');
    this.me = user = found.user;
    this.objects = found.objects;
    this.people = [
      { ...NOBODY, id: user.id, firstName: 'Ann', lastName: 'Lee', loginName: 'ann@example.com', email: 'ann@example.com', title: 'Director', role: 'admin', lastSeenAt: ago(0), records: 12 },
      { ...NOBODY, id: MARA, firstName: 'Mara', lastName: 'Quist', loginName: 'mara@example.com', email: 'mara@example.com', title: 'Team Lead', role: 'manager', managerId: user.id, lastSeenAt: ago(DAY), records: 8 },
      { ...NOBODY, id: BEN, firstName: 'Ben', lastName: 'Carver', loginName: 'ben@example.com', email: 'ben@example.com', phone: '555-0161', managerId: MARA, apps: ['Sales'], lastSeenAt: ago(5 * 60_000), records: 31 },
      { ...NOBODY, id: ZOE, firstName: 'Zoe', lastName: 'Varga', loginName: 'zoe@example.com', email: 'zoe@example.com', state: 'invited', hasAuthenticator: false, invitedUntil: ago(-3 * DAY) },
      { ...NOBODY, id: OLD, firstName: 'Kurt', lastName: 'Blom', loginName: 'kurt@example.com', email: 'kurt@example.com', state: 'off', records: 4 },
    ];
    for (const p of this.people.slice(1)) {
      await inDatabase(this.program.installation, 'INSERT INTO o_user (id, isdeleted, isactive, firstname, lastname, username, email, createddate, lastmodifieddate) VALUES ($1, false, $2, $3, $4, $5, $5, now(), now()) ON CONFLICT DO NOTHING', [p.id, p.state === 'active', p.firstName, p.lastName, p.loginName]);
    }
    for (const o of this.objects) if (o.hasOwner !== false && o.name !== 'User') this.sharing[o.name] = 'private';
    this.lines = Array.from({ length: 120 }, (_, i): LogLineView => {
      const p = this.people[i % 3]!;
      const what = ['sign-in', 'export', 'records-given', 'sign-in-refused', 'role-changed', 'something-new'][i % 6]!;
      const text = { 'sign-in': 'Signed in with Chrome on Windows.', export: 'Took out 40 leads as a file.', 'records-given': 'Gave 3 leads to Ben Carver.', 'sign-in-refused': 'A wrong password for ann@example.com.', 'role-changed': 'Role Rep: Lead: -delete' }[what] ?? 'Did something that is new here.';
      return { id: String(1000 - i), at: ago(i * 3600_000), who: what === 'sign-in-refused' ? null : { id: p.id, name: `${p.firstName} ${p.lastName}` }, through: what === 'export' && i % 4 === 1 ? 'AI' : null, what, text, address: '192.0.2.10' };
    });
    await this.page.context().route((url) => url.pathname.startsWith('/api/'), (route) => this.answer(route));
  }

  /** What a page asked, by method and the end of its path. */
  sent(method: string, path: string): Asked[] { return this.asked.filter((a) => a.method === method && a.path === path); }
  signOut(): void { this.step = 'sign-in'; }
  /** Signed out in the moment of the page's next request of this method, so that no question the page asks by itself is before it. */
  signOutAt(method: string): void { this.endsAt = method; }
  private endsAt: string | null = null;
  /** The person as somebody without the rights of an admin. */
  as(permissions: readonly string[], apps: readonly string[] | null = null): void {
    this.permissions = permissions;
    this.apps = apps;
    this.can = { builder: permissions.includes('app-builder.use') };
  }

  private async answer(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (this.main === 'off') return route.abort('connectionrefused');
    if (this.main === 'asleep') return route.fulfill({ status: 503, headers: { 'retry-after': '5' }, json: { message: ASLEEP, error: ASLEEP } });
    const body = (method === 'GET' ? {} : (() => { try { return request.postDataJSON() as Record<string, unknown> | null; } catch { return null; } })()) ?? {};
    const send = ({ status = 200, body: json, headers }: Said): Promise<void> => route.fulfill({ status, json, ...(headers && { headers }) });
    if (url.pathname.startsWith('/api/team/')) {
      const path = url.pathname.slice('/api/team'.length);
      if (path !== '/state') this.asked.push({ method, path, body });
      return send(this.door(method, path, body));
    }
    if (url.pathname !== '/api/this-computer' && !url.pathname.startsWith('/api/crm/')) return route.fallback();
    if (method === this.endsAt) { this.endsAt = null; this.signOut(); }
    if (this.step !== 'in') return send(refuse(401, 'Sign in first.'));
    if (url.pathname === '/api/this-computer') return send({ body: { ai: this.here, joined: true, mainName: 'FRONT-DESK' } satisfies ThisComputerView });
    const path = url.pathname.slice('/api/crm'.length);
    if (method !== 'GET' || path.startsWith('/team/')) this.asked.push({ method, path, body });
    if (path.startsWith('/team/')) return send(await this.about(method, path.slice('/team'.length), body, url.searchParams));
    if (method === 'PUT' && path === '/settings' && String(body['key']) in this.settings) {
      this.settings = { ...this.settings, [String(body['key'])]: body['value'] as number };
      return send({ body: { ok: true } });
    }
    if (path === '/session') {
      if (this.apps?.length === 0) return send(refuse(403, 'No app is open to you yet. Ask an admin of your team.'));
      const found = await (await route.fetch()).json() as SessionView;
      const apps = found.apps.filter((a) => this.apps === null || this.apps.includes(a.name));
      const { builder = true, ...can } = this.can;
      return send({ body: { ...found, settings: { ...found.settings, ...this.settings }, user: { ...found.user, role: this.permissions.includes('users.manage') ? 'admin' : 'rep', permissions: this.permissions }, apps, can: { ...found.can, ...can, builder, sales: apps.some((a) => a.name === 'Sales') } } });
    }
    // The questions of an AI program are open to a page only, and what is fetched here doesn't come from one.
    if (this.rewrite && path !== '/changes' && path !== '/ai/asks') {
      const res = await route.fetch();
      const text = await res.text();
      return route.fulfill({ response: res, body: this.rewrite(text, path, method) });
    }
    return route.fallback();
  }

  /** Whether a try may go on; otherwise the answer for a wrong one. */
  private wrong(message: string): Said {
    this.wrongTries += 1;
    return this.waitSeconds && this.wrongTries >= 3 ? refuse(429, TOO_MANY, { waitSeconds: this.waitSeconds }) : refuse(400, message);
  }

  private door(method: string, path: string, body: Record<string, unknown>): Said {
    const step = (next: TeamState['step']): Said => { this.step = next; return { body: { step: next } }; };
    switch (`${method} ${path}`) {
      case 'GET /state': return { body: { mode: this.mode, step: this.step, team: this.step === 'claim' ? null : this.team, ...(this.restored && this.step === 'in' && { afterRestore: true }) } satisfies TeamState };
      case 'POST /sign-in': return body['password'] === PASSWORD && this.people.some((p) => p.loginName === body['loginName']) ? step('second-step') : this.wrong(NOT_RIGHT);
      case 'POST /second-step': {
        const code = String(body['code']);
        if (this.step === 'sign-in') return refuse(401, 'Sign in first.');
        if (code !== CODE && !this.codes.includes(code)) return this.wrong(CODE_NOT_RIGHT);
        this.codes = this.codes.filter((c) => c !== code);
        return step('in');
      }
      case 'POST /sign-out': step('sign-in'); return { body: { ok: true } };
      case 'PUT /password': return body['old'] === PASSWORD ? { body: { ok: true } } : refuse(400, PASSWORD_NOT_RIGHT);
      case 'POST /invitation/look': { const found = this.invitations.get(String(body['token'])); return found ? { body: found } : refuse(404, NO_INVITATION); }
      case 'POST /invitation': {
        const token = String(body['token']);
        const found = this.invitations.get(token);
        if (!found) return refuse(404, NO_INVITATION);
        if (found.what === 'authenticator' && body['password'] !== PASSWORD) return this.wrong(PASSWORD_NOT_RIGHT);
        this.invitations.delete(token);
        this.accepted = found.loginName;
        // Somebody whose password was reset has their authenticator still.
        return step(found.what === 'password' ? 'second-step' : 'set-up');
      }
      case 'POST /claim': if (body['code'] !== 'QUAY-7731') return refuse(400, "This code isn't right, or a newer one was made since. On the server, `sudo sales-suite claim-code` shows a new one."); this.team = String(body['team']); return step('set-up');
      case 'POST /authenticator': if (this.step === 'in' && (body['password'] !== PASSWORD || (body['code'] !== CODE && !this.codes.includes(String(body['code']))))) return refuse(400, body['password'] === PASSWORD ? CODE_NOT_RIGHT : PASSWORD_NOT_RIGHT); return { body: AUTHENTICATOR };
      case 'POST /authenticator/confirm': if (body['code'] !== CODE) return refuse(400, CODE_NOT_RIGHT); { const keysEnded = this.step === 'in' ? 1 : 0; this.step = 'in'; return { body: { codes: CODES, keysEnded } }; }
      case 'POST /recovery-codes': return body['password'] === PASSWORD && body['code'] === CODE ? { body: { codes: [...CODES].reverse() } } : refuse(400, body['password'] === PASSWORD ? CODE_NOT_RIGHT : PASSWORD_NOT_RIGHT);
      default: return refuse(404, `Nobody answers ${method} ${path}.`);
    }
  }

  private rolesView(): RolesView {
    const owned = this.objects.filter((o) => o.name in this.sharing);
    return {
      roles: this.roles,
      objects: [
        ...owned.map((o) => ({ name: o.name, label: o.labelPlural, icon: o.icon, sharing: this.sharing[o.name]!, follows: [] })),
        { name: 'OpportunityContactRole', label: 'Contact Roles', icon: 'standard:contact', sharing: null, follows: ['Opportunity'] },
      ],
    };
  }
  private invitation(person: PersonRow): NewInvitation {
    return { person, text: this.mode === 'server' ? `https://suite.example.com/invitation#tok-${person.id}` : connection('q7Zk2mXw'), expiresAt: ago(-3 * DAY) };
  }
  private put(person: PersonRow): PersonRow {
    this.people = this.people.some((p) => p.id === person.id) ? this.people.map((p) => (p.id === person.id ? person : p)) : [...this.people, person];
    return person;
  }
  private async give(object: string, ids: readonly string[], whom: (i: number) => string): Promise<Said> {
    const by = new Map<string, number>();
    for (const [i, id] of ids.entries()) {
      const to = whom(i);
      await this.program.call('PATCH', `/records/${object}/${id}`, { values: { OwnerId: to } });
      by.set(to, (by.get(to) ?? 0) + 1);
    }
    return { body: { given: ids.length, refused: 0, by: [...by].map(([id, records]) => ({ id, records, name: this.nameOf(id) })) } };
  }
  nameOf(id: string): string { const p = this.people.find((x) => x.id === id); return p ? `${p.firstName} ${p.lastName}` : ''; }

  /** The answer while the password or the code is missing or wrong, for what only the person themself may do. */
  private unproved(body: Record<string, unknown>): Said | null {
    const missing = this.proof.filter((field) => body[field] === undefined);
    if (missing.length > 0) return refuse(400, 'Type your password again.', { errors: missing.map((field) => ({ field, code: 'NEEDED', message: 'Type it again.' })) });
    if (this.proof.length > 0 && body['password'] !== PASSWORD) return refuse(400, PASSWORD_NOT_RIGHT);
    return this.proof.includes('code') && body['code'] !== CODE ? refuse(400, CODE_NOT_RIGHT) : null;
  }
  private async about(method: string, path: string, body: Record<string, unknown>, query: URLSearchParams): Promise<Said> {
    const [, part, id = '', then] = path.split('/').map(decodeURIComponent);
    const person = this.people.find((p) => p.id === id);
    switch (`${method} ${part}${id && part !== 'turns' ? '/:id' : ''}${then ? `/${then}` : ''}`) {
      case 'GET names': return { body: this.people.map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}`, active: p.state !== 'off', ...(p.id === this.me.id && { me: true }), inTeam: this.below.includes(p.id) })) };
      case 'GET people': return { body: this.people };
      case 'POST people': {
        if (this.people.some((p) => p.loginName === body['loginName'])) return refuse(400, 'Somebody else has this sign-in name. Choose another one.');
        return { body: this.invitation(this.put({ ...NOBODY, ...body, id: `005new${this.people.length}`, state: 'invited', hasAuthenticator: false, invitedUntil: ago(-3 * DAY) })) };
      }
      case 'PATCH people/:id': return { body: this.put({ ...person!, ...body }) };
      case 'POST people/:id/invite': case 'POST people/:id/reset': return this.unproved(body) ?? { body: this.invitation(this.put({ ...person!, invitedUntil: ago(-3 * DAY) })) };
      case 'DELETE people/:id/invite': return person!.invitedUntil === null ? refuse(409, NO_OPEN_INVITATION) : { body: this.put({ ...person!, invitedUntil: null }) };
      case 'GET people/:id/closed-to': return { body: { records: 0, said: null } };
      case 'POST people/:id/off': return person!.role === 'admin' ? refuse(409, 'This is the only admin who can sign in. Make somebody else an admin first, and let them finish their sign-in.') : { body: this.put({ ...person!, state: 'off', records: body['giveTo'] ? 0 : person!.records }) };
      case 'POST people/:id/on': return { body: this.put({ ...person!, state: 'active' }) };
      case 'GET people/:id/sessions': return { body: this.sessions.slice(1).map((s) => ({ ...s, id: `${id}-${s.id}` })) };
      case 'GET sessions': return { body: this.sessions };
      case 'DELETE sessions/:id': this.sessions = this.sessions.filter((s) => s.id !== id); return { body: { ok: true } };
      case 'DELETE sessions': { const all = this.sessions.length; this.sessions = this.sessions.filter((s) => s.current); return { body: { ended: all - this.sessions.length } }; }
      case 'GET roles': return { body: this.rolesView() };
      case 'PUT roles/:id': this.roles = this.roles.map((r) => (r.id === id ? { ...r, ...body, objects: smallNames(body['objects'] as RoleView['objects']) } : r)); return { body: this.roles.find((r) => r.id === id) };
      case 'PUT sharing/:id': this.sharing[id] = body['sharing'] as Sharing; return { body: this.rolesView() };
      case 'POST give/:id': case 'POST give': return this.give(String(body['object']), body['ids'] as string[], () => String(body['to']));
      case 'POST give-in-turn': return this.turns.people.length === 0 ? { body: { given: 0, refused: (body['ids'] as string[]).length, by: [] } } : this.give(String(body['object']), body['ids'] as string[], (i) => this.turns.people[i % this.turns.people.length]!);
      case 'GET turns': return { body: this.turns };
      case 'PUT turns': this.turns = { ...this.turns, ...body, next: (body['people'] as string[])[0] ?? null }; return { body: this.turns };
      case 'GET log': {
        const found = this.lines.filter((l) => (!query.get('who') || l.who?.id === query.get('who')) && (!query.get('what') || l.what === query.get('what')) && (!query.get('before') || Number(l.id) < Number(query.get('before'))));
        const limit = Number(query.get('limit') ?? 50);
        return { body: { lines: found.slice(0, limit), more: found.length > limit } };
      }
      case 'GET ai-keys': return { body: query.get('all') ? this.keys : this.keys.filter((k) => k.person.id === this.me.id) };
      case 'POST ai-keys': {
        const refused = this.unproved(body);
        if (refused) return refused;
        const row: AiKeyRow = { id: `k${this.keys.length + 1}`, label: String(body['label']), person: { id: this.me.id, name: ANN }, madeAt: ago(0), lastUsedAt: null, lastClient: null };
        this.keys = [...this.keys, row];
        return { body: { key: 'ssk_example_4f7a9c2e8b1d6035', row } };
      }
      case 'DELETE ai-keys/:id': this.keys = this.keys.filter((k) => k.id !== id); return { body: { ok: true } };
      case 'GET office': return { body: { ...this.office, mode: this.mode } };
      case 'PUT office': this.office = { ...this.office, keepAwake: body['keepAwake'] === true }; return { body: { ...this.office, mode: this.mode } };
      case 'GET after-restore': return { body: this.restored ? { backupMadeAt: ago(3 * DAY), restoredAt: ago(0), people: this.people.filter((p) => p.state !== 'off') } satisfies AfterRestoreView : null };
      case 'POST after-restore/:id': {
        if (!this.restored) return refuse(409, 'There is nothing to look at: no backup was restored, or an admin has looked at the people already.');
        const off = body['off'] as string[];
        this.people = this.people.map((p) => (off.includes(p.id) ? { ...p, state: 'off' } : p));
        this.restored = false;
        return { body: { ok: true, switchedOff: off.length } };
      }
      case 'POST office/:id/confirm': if (body['code'] !== CODE) return refuse(400, CODE_NOT_RIGHT); if (!this.starting) return refuse(400, NOT_STARTED); this.starting = { ...this.starting, ready: true }; return { body: { codes: CODES } };
      case 'POST office/:id/finish': {
        if (!this.starting?.ready) return refuse(400, NOT_STARTED);
        Object.assign(this, { mode: 'office', team: this.starting.team, step: 'in', starting: null });
        return { body: { step: 'in' } };
      }
      case 'GET office/:id': if (id === 'earlier') return { body: this.earlier }; return { body: { text: connection(['h4Tn9bRe', 'Qm7xW2pK'][this.connections % 2]!) } };
      case 'POST office/:id': {
        if (id === 'on') { this.starting = { team: String(body['team']), ready: false }; return { body: AUTHENTICATOR }; }
        // What is done at the main computer itself is refused through its door, whatever was typed.
        if (this.office.atMainComputer === false && id !== 'off') return refuse(403, AT_THE_MAIN_COMPUTER);
        type Network = NonNullable<OfficeView['otherNetworks']>[number];
        const waiting = this.office.otherNetworks ?? [];
        const fits = (one: Network, sent: Partial<Network>): boolean => (sent.range === undefined || one.range === sent.range) && (sent.card === undefined || one.card === sent.card) && (sent.address === undefined || one.address === sent.address);
        if (id === 'here') {
          // The answer takes the networks that its question named, and no other one. When it named none of those the computer is in, the door waits for the network.
          const named = (Array.isArray(body['networks']) ? body['networks'] : []) as Network[];
          const left = waiting.filter((one) => !named.some((sent) => fits(one, sent)));
          const shut = waiting.length > 0 && left.length === waiting.length;
          // The same computer keeps its connection: the text for joining stays as it was.
          if (body['same'] !== true) this.connections += 1;
          this.office = { ...this.office, reachable: !shut, waits: shut ? 'network' : null, problem: shut ? OTHER_NETWORK : body['same'] === true ? null : FROM_BACKUP, otherNetwork: left.length > 0, ...(this.office.otherNetworks && { otherNetworks: left }) };
          return { body: { ...this.office, mode: this.mode } };
        }
        if (id === 'network') {
          // One yes is for one network: the one with that card and that address.
          const meant = waiting.filter((one) => fits(one, body as Partial<Network>));
          if (meant.length > 1) return refuse(409, WHICH_NETWORK);
          const left = waiting.filter((one) => !meant.includes(one));
          this.office = { ...this.office, reachable: true, waits: null, otherNetwork: left.length > 0, ...(this.office.otherNetworks && { otherNetworks: left }), problem: null };
          return { body: { ...this.office, mode: this.mode } };
        }
        if (body['password'] !== PASSWORD || body['code'] !== CODE) return refuse(400, body['password'] === PASSWORD ? CODE_NOT_RIGHT : PASSWORD_NOT_RIGHT);
        if (id === 'new-connection') { this.connections += 1; this.office = { ...this.office, computers: [] }; return { body: { ...this.office, mode: this.mode } }; }
        this.mode = 'solo'; this.step = 'in';
        return { body: { ok: true } };
      }
      case 'PUT backup': if (this.office.atMainComputer === false) return refuse(403, AT_THE_MAIN_COMPUTER); this.office = { ...this.office, backup: { ...this.office.backup, ...body } }; return { body: { ...this.office, mode: this.mode } };
      case 'POST backup/:id': this.office = { ...this.office, backup: { ...this.office.backup, last: { at: ago(0), file: `${this.office.backup.folder}\\sales-suite-2027-01-04.zip`, bytes: 48_300_000, problem: null } } }; return { body: { ...this.office, mode: this.mode } };
      default: return refuse(404, `Nobody answers ${method} /team${path}.`);
    }
  }
}

/** The whole name of a box, with or without the star of one that has to be filled in. */
export const labelled = (name: string): RegExp => new RegExp(`^(\\* )?${name}$`);

/** Takes the lines about answers that a test asked for (a wrong password, somebody who is signed out) out of the list. */
export function provoked(errors: string[], ...statuses: readonly number[]): void {
  const mine = (line: string): boolean => /Failed to load resource/.test(line) && (statuses.length === 0 ? /ERR_/.test(line) : statuses.some((s) => line.includes(`status of ${s}`)));
  expect(errors.some(mine), 'the test asked for it').toBe(true);
  errors.splice(0, errors.length, ...errors.filter((line) => !mine(line)));
}

export const test = base.extend<{ readonly world: World }>({
  world: async ({ page, program: running }, use) => {
    const world = new World(page, running);
    await world.start();
    await use(world);
    await page.context().unrouteAll({ behavior: 'ignoreErrors' });
  },
});
