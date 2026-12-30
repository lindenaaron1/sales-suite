import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addPerson, count, join, later, proof, signIn, teamWorld, turnOn, type Member, type TeamWorld } from './world.js';

// What a session that somebody left open can't do by itself, and who hears of what was done.
const MINUTE = 60_000;
const BOTH = { status: 400, body: { message: 'Type your password and a code from your authenticator app to do this.', errors: [{ field: 'password', code: 'NEEDED' }, { field: 'code', code: 'NEEDED' }] } };
const CODE = { status: 400, body: { message: 'Type a code from your authenticator app too.', errors: [{ field: 'code', code: 'NEEDED' }] } };
const PASSWORD_FIRST = { status: 400, body: { message: 'Type your password to do this.', errors: [{ field: 'password', code: 'NEEDED' }] } };

interface Role { id: string; objects: Record<string, Record<string, boolean>>; others: Record<string, boolean>; program: Record<string, boolean> }
interface Roles { roles: Role[]; objects: { name: string; label: string; sharing: string | null }[] }

let world: TeamWorld;
let admin: Member;
let kim: Member;
let robin: Member;
let gone: Member;
let sam: { id: string };
beforeAll(async () => {
  world = await teamWorld({ leads: 2 });
  admin = await turnOn(world);
  kim = await join(world, admin, { loginName: 'kim', firstName: 'Kim', lastName: 'Alder', role: 'admin' });
  robin = await join(world, admin, { loginName: 'robin' });
  gone = await join(world, admin, { loginName: 'devon', firstName: 'Devon', lastName: 'Elmhurst' });
  sam = await addPerson(admin, { loginName: 'sam', firstName: 'Sam', lastName: 'Rowan' });
  expect((await admin.browser.post(`/team/people/${gone.id}/off`, { giveTo: null })).status).toBe(200);
});
afterAll(() => world.close());

const roles = async (): Promise<Roles> => (await admin.browser.get('/team/roles')).body as Roles;
const rep = async (): Promise<Role> => (await roles()).roles.find((role) => role.id === 'rep')!;
const sharingOf = async (object: string): Promise<string | null> => (await roles()).objects.find((o) => o.name === object)!.sharing;
const stateOf = async (id: string): Promise<{ state: string; role_id: string }> => (await world.core.db.query<{ state: string; role_id: string }>('SELECT state, role_id FROM team_people WHERE user_id = $1', [id])).rows[0]!;
const titles = async (userId: string): Promise<string[]> => (await world.core.db.query<{ title: string }>('SELECT title FROM crm_notices WHERE user_id = $1 ORDER BY id', [userId])).rows.map((row) => row.title);
const notice = async (userId: string, title: string): Promise<{ text: string; href: string | null }> =>
  (await world.core.db.query<{ text: string; href: string | null }>('SELECT text, href FROM crm_notices WHERE user_id = $1 AND title = $2 ORDER BY id DESC LIMIT 1', [userId, title])).rows[0]!;
const lines = async (what: string): Promise<string[]> => (await world.core.db.query<{ text: string }>('SELECT text FROM team_log WHERE what = $1 ORDER BY id', [what])).rows.map((row) => row.text);

/** What somebody with a copy of an admin's session would send to get in for good, each with the body it needs. */
async function waysIn(): Promise<[string, string, Record<string, unknown>][]> {
  const { objects, others, program } = await rep();
  return [
    ['PUT', '/team/sharing/Account', { sharing: 'edit' }],
    ['PUT', '/team/roles/rep', { objects, others, program: { ...program, builder: true } }],
    ['POST', '/team/people', { firstName: 'Toni', lastName: 'Thornfield', loginName: 'toni', email: '', title: '', phone: '', role: 'manager', managerId: null, apps: null }],
    ['POST', `/team/people/${gone.id}/on`, {}],
    ['POST', `/team/people/${sam.id}/invite`, {}],
    ['PATCH', `/team/people/${robin.id}`, { role: 'manager' }],
    // Whoever stands above somebody sees their records.
    ['PATCH', `/team/people/${kim.id}`, { managerId: robin.id }],
    // Whoever has another sign-in name than they know is shut out.
    ['PATCH', `/team/people/${gone.id}`, { loginName: 'devon.e' }],
  ];
}

describe('a session that somebody left open', () => {
  it('opens nothing for good some minutes after its last code: not the sharing, a role, a manager, a new person, an invitation or switching on', async () => {
    const before = { sharing: await sharingOf('Account'), rep: await rep(), people: await count(world, 'team_people'), invitations: (await world.core.db.query('SELECT hash FROM team_invitations ORDER BY 1')).rows };
    later(world, 10 * MINUTE);
    const ways = await waysIn();
    for (const [method, path, body] of ways) expect(await admin.browser.send(method, path, body), `${method} ${path}`).toMatchObject(BOTH);
    // The password alone, as somebody may know it who looked over a shoulder, is not enough either.
    for (const [method, path, body] of ways) expect(await admin.browser.send(method, path, { ...body, password: admin.password }), `${method} ${path}`).toMatchObject(CODE);
    expect(await admin.browser.send('PUT', '/team/sharing/Account', { sharing: 'edit', password: 'not the password at all', code: '000000' })).toMatchObject({ status: 400, body: { message: 'The password isn\'t right.' } });
    expect((await admin.browser.send('PUT', '/team/sharing/Account', { sharing: 'edit', password: admin.password, code: '000000' })).body.message).toContain('This code isn\'t right.');

    expect(await sharingOf('Account')).toBe(before.sharing);
    expect(await rep()).toEqual(before.rep);
    expect(await count(world, 'team_people')).toBe(before.people);
    expect((await world.core.db.query('SELECT hash FROM team_invitations ORDER BY 1')).rows).toEqual(before.invitations);
    expect([await stateOf(gone.id), await stateOf(robin.id)]).toEqual([{ state: 'off', role_id: 'rep' }, { state: 'active', role_id: 'rep' }]);
  });

  it('does them with the password and a code, and then asks nothing for five minutes', async () => {
    const [first, ...rest] = await waysIn();
    expect((await admin.browser.send(first![0], first![1], { ...first![2], ...proof(world, admin) })).status).toBe(200);
    // An admin who adds ten people types it once.
    for (const [method, path, body] of rest) expect((await admin.browser.send(method, path, body)).status, `${method} ${path}`).toBe(200);
    expect(await sharingOf('Account')).toBe('edit');
    expect((await rep()).program.builder).toBe(true);
    expect([await stateOf(gone.id), await stateOf(robin.id)]).toEqual([{ state: 'active', role_id: 'rep' }, { state: 'active', role_id: 'manager' }]);
    later(world, 4 * MINUTE);
    expect(await admin.browser.send('PUT', '/team/sharing/Account', { sharing: 'read' })).toMatchObject({ status: 200 });
    later(world, MINUTE);
    expect(await admin.browser.send('PUT', '/team/sharing/Account', { sharing: 'private' })).toMatchObject(BOTH);
    expect(await sharingOf('Account')).toBe('read');
    // What was asked with every request before is still asked with every request: the password for a new admin, a key and a reset.
    expect((await admin.browser.send('PUT', '/team/sharing/Account', { sharing: 'read', ...proof(world, admin) })).status).toBe(200);
    for (const [path, body] of [['/team/ai-keys', { label: 'Laptop' }], ['/team/people', { lastName: 'Fernhill', loginName: 'frankie', role: 'admin' }], [`/team/people/${robin.id}/reset`, { what: 'password' }]] as const) {
      expect(await admin.browser.post(path, body), path).toMatchObject(PASSWORD_FIRST);
    }
  });

  it('is not fresh because the person typed a code at another computer', async () => {
    later(world, 10 * MINUTE);
    const elsewhere = await signIn(world, admin);
    // The copy of the old session has the password, and no code: the code of the other computer does not count here.
    for (const [path, body] of [['/team/ai-keys', { label: 'Laptop' }], ['/team/people', { lastName: 'Fernhill', loginName: 'frankie', role: 'admin' }], [`/team/people/${robin.id}/reset`, { what: 'password' }]] as const) {
      expect(await admin.browser.post(path, { ...body, password: admin.password }), path).toMatchObject(CODE);
    }
    expect(await admin.browser.send('PUT', '/team/sharing/Account', { sharing: 'private' })).toMatchObject(BOTH);
    expect([await count(world, 'team_ai_keys'), await count(world, 'team_people', "login_name = 'frankie'"), await count(world, 'team_invitations', 'user_id = $1 AND used_at IS NULL', [robin.id]), await sharingOf('Account')]).toEqual([0, 0, 0, 'read']);
    // Where the code was typed, the password is enough, and for the sharing nothing is asked.
    expect((await elsewhere.post('/team/ai-keys', { label: 'Laptop', password: admin.password })).status).toBe(200);
    expect((await elsewhere.send('PUT', '/team/sharing/Account', { sharing: 'private' })).status).toBe(200);
    // A code that is typed for a proof makes this session fresh, and no other.
    expect((await admin.browser.send('PUT', '/team/sharing/Account', { sharing: 'read', ...proof(world, admin) })).status).toBe(200);
    expect((await admin.browser.send('PUT', '/team/sharing/Account', { sharing: 'private' })).status).toBe(200);
    later(world, 6 * MINUTE);
    expect(await elsewhere.send('PUT', '/team/sharing/Account', { sharing: 'read' })).toMatchObject(BOTH);
  });

  it('resets nobody else without the password, however fresh it is', async () => {
    const [fresh, robins] = [await signIn(world, admin), await signIn(world, robin)];
    const sessions = await count(world, 'team_sessions', 'user_id = $1', [robin.id]);
    for (const what of ['password', 'authenticator']) {
      expect(await fresh.post(`/team/people/${robin.id}/reset`, { what }), what).toMatchObject(PASSWORD_FIRST);
      expect(await fresh.post(`/team/people/${robin.id}/reset`, { what, password: 'not the password at all' }), what).toMatchObject({ status: 400, body: { message: 'The password isn\'t right.' } });
    }
    // Robin is as they were: signed in, with their password, their authenticator and no invitation.
    expect(await count(world, 'team_sessions', 'user_id = $1', [robin.id])).toBe(sessions);
    expect(await count(world, 'team_invitations', 'user_id = $1 AND used_at IS NULL', [robin.id])).toBe(0);
    expect(await count(world, 'team_people', 'user_id = $1 AND password_hash IS NOT NULL AND otp_secret IS NOT NULL', [robin.id])).toBe(1);
    expect((await robins.get('/session')).status).toBe(200);
  });
});

describe('somebody new in the team, by a copy of the session of an admin', () => {
  it('is told to every admin, also to the one whose session it was', async () => {
    const mine = async (): Promise<string[]> => (await titles(admin.id)).filter((title) => title.startsWith('You '));
    const before = { kim: (await titles(kim.id)).length, dana: (await mine()).length };
    const copy = await signIn(world, admin);
    const added = await copy.post('/team/people', { firstName: 'Lou', lastName: 'Marsh', loginName: 'lou', role: 'manager' });
    expect(added.status).toBe(200);
    const id = (added.body as { person: { id: string } }).person.id;
    expect((await copy.post(`/team/people/${id}/invite`, {})).status).toBe(200);
    expect((await copy.post(`/team/people/${id}/off`, { giveTo: null })).status).toBe(200);
    expect((await copy.post(`/team/people/${id}/on`, {})).status).toBe(200);
    expect((await titles(kim.id)).slice(before.kim)).toEqual(['Somebody was added to the team', 'A new invitation was made', 'Somebody was switched on again']);
    expect((await mine()).slice(before.dana)).toEqual(['You added somebody to the team', 'You made a new invitation', 'You switched somebody on again']);
    expect(await notice(kim.id, 'Somebody was added to the team')).toEqual({ text: 'Dana Ashdown added Lou Marsh to the team.', href: '/settings/people' });
    expect((await notice(admin.id, 'You added somebody to the team')).text).toMatch(/^You added Lou Marsh to the team\. If that wasn't you, .* and switch them off under Settings, People\.$/);
  });
});

describe('what an admin changes about who sees and does what', () => {
  it('is found behind the bell by the other admins, and by whoever it is about', async () => {
    const before = { kim: (await titles(kim.id)).length, robin: (await titles(robin.id)).length, dana: (await titles(admin.id)).length, gone: (await titles(gone.id)).length };
    const since = async (): Promise<Record<string, string[]>> => ({ kim: (await titles(kim.id)).slice(before.kim), robin: (await titles(robin.id)).slice(before.robin), dana: (await titles(admin.id)).slice(before.dana), gone: (await titles(gone.id)).slice(before.gone) });
    const dana = await signIn(world, admin);

    // The sharing: the other admin hears of it, with what it was and what it is.
    expect((await dana.send('PUT', '/team/sharing/Account', { sharing: 'edit' })).status).toBe(200);
    expect(await since()).toEqual({ kim: ['The sharing of Account was changed'], robin: [], dana: [], gone: [] });
    expect(await notice(kim.id, 'The sharing of Account was changed')).toEqual({
      text: 'Dana Ashdown changed who sees the records of others. Account: before, only the owner and those above them; now, everybody can read and change. It counts at once.', href: '/settings/sharing',
    });
    // Saved as it is: nothing changed, nobody is told.
    expect((await dana.send('PUT', '/team/sharing/Account', { sharing: 'edit' })).status).toBe(200);
    expect((await since()).kim).toHaveLength(1);

    // A role: the other admin, and everybody who has the role and is not switched off. Robin is a manager by now, Devon a rep.
    const { objects, others, program } = await rep();
    expect((await dana.send('PUT', '/team/roles/rep', { objects, others, program: { ...program, builder: false } })).status).toBe(200);
    expect(await since()).toEqual({ kim: ['The sharing of Account was changed', 'The role Rep was changed'], robin: [], dana: [], gone: ['What your role may do was changed'] });
    expect(await notice(kim.id, 'The role Rep was changed')).toEqual({ text: 'Dana Ashdown changed what a role may do. Role Rep: -builder. It counts at once for everybody who has this role.', href: '/settings/roles' });
    expect((await notice(gone.id, 'What your role may do was changed')).text).toBe('An admin changed what your role, Rep, may do. It counts from your next click on. An admin can tell you what is different.');
    expect((await dana.send('PUT', '/team/roles/rep', { objects, others, program: { ...program, builder: false } })).status).toBe(200);
    expect((await since()).kim).toHaveLength(2);

    // Another role for one person: they are told, and the other admin.
    expect((await dana.send('PATCH', `/team/people/${robin.id}`, { role: 'rep' })).status).toBe(200);
    expect(await since()).toEqual({ kim: ['The sharing of Account was changed', 'The role Rep was changed', 'Somebody has another role'], robin: ['You have another role'], dana: [], gone: ['What your role may do was changed'] });
    expect((await notice(kim.id, 'Somebody has another role')).text).toBe('Dana Ashdown gave Robin Birchwood the role Rep.');
    expect((await notice(robin.id, 'You have another role')).text).toBe('Dana Ashdown gave you the role Rep. It counts from your next click on.');
    // Their name or their phone number is no change of what they may do.
    expect((await dana.send('PATCH', `/team/people/${robin.id}`, { title: 'Account Executive', role: 'rep' })).status).toBe(200);
    expect((await since()).robin).toHaveLength(1);

    // Another manager sees the records of whoever is below them: both are told, and so is the other admin.
    const devon = await titles(gone.id);
    expect((await dana.send('PATCH', `/team/people/${gone.id}`, { managerId: robin.id })).status).toBe(200);
    expect((await titles(gone.id)).slice(devon.length)).toEqual(['You have another manager']);
    expect((await notice(gone.id, 'You have another manager')).text).toBe('Dana Ashdown made Robin Birchwood your manager. Whoever is above you sees your records.');
    expect((await notice(robin.id, 'You have somebody new in your team')).text).toBe('Dana Ashdown made you the manager of Devon Elmhurst. You see their records now.');
    expect((await notice(kim.id, 'Somebody has another manager')).text).toBe('Dana Ashdown made Robin Birchwood the manager of Devon Elmhurst. Whoever is above somebody sees their records.');
    // Saved as it is: nobody is told again.
    expect((await dana.send('PATCH', `/team/people/${gone.id}`, { managerId: robin.id })).status).toBe(200);
    expect(await titles(gone.id)).toHaveLength(devon.length + 1);
    expect((await dana.send('PATCH', `/team/people/${gone.id}`, { managerId: null })).status).toBe(200);
    expect((await notice(gone.id, 'You have another manager')).text).toBe('Dana Ashdown changed your entry: you have no manager now.');
  });

  it('tells whoever made an admin, switched one on or added one that it was done with their sign-in', async () => {
    const dana = await signIn(world, admin);
    const before = (await titles(admin.id)).length;
    expect((await dana.send('PATCH', `/team/people/${robin.id}`, { role: 'admin', password: admin.password })).status).toBe(200);
    expect((await dana.post(`/team/people/${robin.id}/off`, { giveTo: null })).status).toBe(200);
    expect((await dana.post(`/team/people/${robin.id}/on`, { password: admin.password })).status).toBe(200);
    expect((await dana.post('/team/people', { lastName: 'Fernhill', firstName: 'Frankie', loginName: 'frankie', role: 'admin', password: admin.password })).status).toBe(200);
    expect((await titles(admin.id)).slice(before)).toEqual(['You made somebody an admin', 'You switched an admin on again', 'You added an admin']);
    expect(await notice(admin.id, 'You made somebody an admin')).toEqual({
      text: 'You gave Robin Birchwood the role of an admin. If that wasn\'t you, somebody used a computer where you are signed in: change your password, sign out everywhere under Settings, My sign-in, and give them their role back under Settings, People.',
      href: '/settings/people',
    });
    expect((await notice(admin.id, 'You switched an admin on again')).text).toContain('You switched Robin Birchwood on again, who is an admin. If that wasn\'t you,');
    // With one admin alone nobody else would have heard of it.
    expect((await dana.send('PATCH', `/team/people/${robin.id}`, { role: 'rep' })).status).toBe(200);
  });
});

describe('opening one\'s records to AI programs in a team', () => {
  it('asks no password, and leaves a line in the history and a notice for the person', async () => {
    const page = await signIn(world, robin);
    later(world, 10 * MINUTE);
    const before = [(await lines('person-changed')).length, (await titles(robin.id)).length];
    expect((await page.get('/ai')).body.mode).not.toBe('records');
    expect(await page.send('PUT', '/ai', { mode: 'records' })).toMatchObject({ status: 200, body: { mode: 'records' } });
    expect((await lines('person-changed')).slice(before[0])).toEqual(['Robin Birchwood opened their records to AI programs that have one of their keys.']);
    expect((await titles(robin.id)).slice(before[1])).toEqual(['AI programs can work with your records now']);
    const told = await notice(robin.id, 'AI programs can work with your records now');
    expect(told.href).toBe('/settings/ai');
    expect(told.text).toMatch(/^That was switched on at Chrome on Windows, from the address 127\.0\.0\.1\. A program with one of your keys reads and changes the records that you can\. If that wasn't you, /);
    // Saved once more, or closed again: nothing new is written.
    expect((await page.send('PUT', '/ai', { mode: 'records' })).status).toBe(200);
    expect((await page.send('PUT', '/ai', { mode: 'build' })).status).toBe(200);
    expect([(await lines('person-changed')).length, (await titles(robin.id)).length]).toEqual([before[0]! + 1, before[1]! + 1]);
  });
});
