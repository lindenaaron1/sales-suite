import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addPerson, Browser, codeOf, count, join, OTHER_PASSWORD, PASSWORD, proof, signIn, teamWorld, THIRD_PASSWORD, turnOn, type Member, type TeamWorld } from './world.js';

let world: TeamWorld;
let admin: Member;
let robin: Member;
beforeAll(async () => {
  world = await teamWorld({ leads: 4 });
  admin = await turnOn(world);
  robin = await join(world, admin, { loginName: 'robin' });
});
afterAll(() => world.close());

interface Row { id: string; firstName: string; lastName: string; loginName: string; email: string; role: string; managerId: string | null; apps: string[] | null; state: string; hasAuthenticator: boolean; records: number }
const people = async (): Promise<Row[]> => (await admin.browser.get('/team/people')).body as Row[];
const userOf = async (id: string): Promise<Record<string, unknown>> => (await world.core.platform.records.get(world.core.systemContext(), 'User', id))!.values;

describe('adding somebody', () => {
  it('names everything that is wrong at once, and adds nothing then', async () => {
    const before = [await count(world, 'team_people'), await count(world, 'o_user')];
    const tried = await admin.browser.post('/team/people', { firstName: 'x'.repeat(41), lastName: ' ', loginName: 'a b', email: 'not an address', role: 5, managerId: 'someone', apps: ['has space'] });
    expect(tried.status).toBe(400);
    for (const part of ['The first name can have at most 40 characters.', 'Give the last name.', 'The sign-in name needs 3 to 80 letters or figures', 'Give a valid e-mail address, or leave it empty.', 'Choose a role.', 'Choose the manager from the list.', 'The list of apps can\'t be read.']) {
      expect(tried.body.message).toContain(part);
    }
    const good = { lastName: 'Coldwater', loginName: 'casey', role: 'rep' };
    const refused: [Record<string, unknown>, string][] = [
      [{ ...good, role: 'emperor' }, 'This role is not there.'], [{ ...good, loginName: ' ROBIN ' }, 'Somebody else has this sign-in name.'], [{ ...good, loginName: 'Dana' }, 'Somebody else has this sign-in name.'],
      [{ ...good, loginName: 'owner' }, 'Somebody else has this sign-in name.'], [{ ...good, managerId: 'a00000000000000000' }, 'This manager is not in the team any more.'], [{ ...good, lastName: 'Cold\u0007water' }, 'The last name can have at most'],
      [{ ...good, loginName: 'ab' }, 'The sign-in name needs'], [{ ...good, loginName: `${'a'.repeat(81)}` }, 'The sign-in name needs'], [{ ...good, apps: 'Sales' }, 'The list of apps'],
    ];
    for (const [body, message] of refused) expect(await admin.browser.post('/team/people', body), JSON.stringify(body).slice(0, 60)).toMatchObject({ status: 400, body: { message: expect.stringContaining(message) } });
    expect([await count(world, 'team_people'), await count(world, 'o_user')]).toEqual(before);
  });

  it('makes their User record and their place in the team, and lists everybody by name without anything secret', async () => {
    const { id } = await addPerson(admin, { loginName: 'Casey.C', firstName: ' Casey ', lastName: 'Coldwater', role: 'manager', apps: ['Sales', 'Sales'] });
    expect(await userOf(id)).toMatchObject({ FirstName: 'Casey', LastName: 'Coldwater', Username: 'casey.c', Email: 'casey.c@example.com', IsActive: true });
    const list = await people();
    expect(list.map((p) => [p.lastName, p.loginName, p.role, p.state, p.hasAuthenticator])).toEqual([
      ['Ashdown', 'dana', 'admin', 'active', true], ['Birchwood', 'robin', 'rep', 'active', true], ['Coldwater', 'casey.c', 'manager', 'invited', false],
    ]);
    // Everything the one person had made is the first admin's.
    expect(list[0]!.records).toBeGreaterThanOrEqual(4);
    expect([list[1]!.records, list[2]!.records]).toEqual([0, 0]);
    expect(list[2]!.apps).toEqual(['Sales']);
    for (const row of list) expect(Object.keys(row).sort()).toEqual(['apps', 'email', 'firstName', 'hasAuthenticator', 'id', 'invitedUntil', 'lastName', 'lastSeenAt', 'loginName', 'managerId', 'phone', 'records', 'role', 'state', 'title']);
    const text = JSON.stringify(list);
    for (const secret of ['scrypt', admin.secret, 'password', 'otp', 'hash']) expect(text).not.toContain(secret);
  });
});

describe('changing somebody', () => {
  it('changes what was sent, keeps the first person\'s user name, and writes down which fields, never what stands in them', async () => {
    const changed = await admin.browser.send('PATCH', `/team/people/${robin.id}`, { firstName: 'Robyn', title: 'Account Executive', phone: '555-0199', loginName: 'Robyn.B', managerId: admin.id, apps: [] });
    expect(changed.body).toMatchObject({ id: robin.id, firstName: 'Robyn', lastName: 'Birchwood', loginName: 'robyn.b', title: 'Account Executive', phone: '555-0199', managerId: admin.id, apps: [], role: 'rep' });
    expect(await userOf(robin.id)).toMatchObject({ FirstName: 'Robyn', Title: 'Account Executive', Username: 'robyn.b' });
    const line = (await admin.browser.get('/team/log?what=person-changed')).body.lines[0];
    expect(line.text).toBe('Dana Ashdown changed the first name, title, phone number, sign-in name, manager, apps of Robyn Birchwood.');
    expect(line.text).not.toContain('555');
    // The session they have goes on, and the new name signs in.
    expect(await robin.browser.get('/session')).toMatchObject({ status: 403, body: { message: 'No app is open to you yet. Ask an admin of your team.' } });
    expect((await admin.browser.send('PATCH', `/team/people/${robin.id}`, { apps: null })).status).toBe(200);
    expect((await robin.browser.get('/session')).body.user.name).toBe('Robyn Birchwood');
    expect((await new Browser(world).post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD })).status).toBe(400);
    expect((await new Browser(world).post('/api/team/sign-in', { loginName: 'ROBYN.B', password: OTHER_PASSWORD })).body).toEqual({ step: 'second-step' });
    expect((await admin.browser.send('PATCH', `/team/people/${robin.id}`, { loginName: 'robin', firstName: 'Robin' })).status).toBe(200);

    expect((await admin.browser.send('PATCH', `/team/people/${admin.id}`, { loginName: 'dana.a' })).body.loginName).toBe('dana.a');
    expect((await userOf(admin.id))['Username']).toBe('owner');
    expect((await admin.browser.send('PATCH', `/team/people/${admin.id}`, { loginName: 'dana' })).status).toBe(200);
    expect((await admin.browser.send('PATCH', `/team/people/${robin.id}`, {})).status).toBe(200);
    for (const [body, message] of [[{ managerId: robin.id }, 'Nobody is their own manager.'], [{ loginName: 'dana' }, 'Somebody else has this sign-in name.'], [{ role: 'nothing' }, 'This role is not there.'], [{ lastName: '' }, 'Give the last name.'], [{ email: 'x' }, 'Give a valid e-mail address']] as const) {
      expect(await admin.browser.send('PATCH', `/team/people/${robin.id}`, body)).toMatchObject({ status: 400, body: { message: expect.stringContaining(message) } });
    }
    // Nobody is below themself: the admin can't be put below somebody they manage.
    expect(await admin.browser.send('PATCH', `/team/people/${admin.id}`, { managerId: robin.id })).toMatchObject({ status: 400, body: { message: expect.stringContaining('Nobody can be below themself.') } });
    expect((await admin.browser.send('PATCH', '/team/people/a00000000000000000', { firstName: 'X' })).status).toBe(404);
    expect((await admin.browser.send('PATCH', '/team/people/nobody', { firstName: 'X' })).status).toBe(400);
  });
});

describe('the last admin who can sign in', () => {
  it('can\'t be switched off, made something else, or have their sign-in reset, also not while a second admin has not finished joining', async () => {
    const tries = async (): Promise<number[]> => [
      (await admin.browser.post(`/team/people/${admin.id}/off`, { giveTo: null })).status, (await admin.browser.send('PATCH', `/team/people/${admin.id}`, { role: 'rep' })).status,
      (await admin.browser.post(`/team/people/${admin.id}/reset`, { what: 'password', ...proof(world, admin) })).status, (await admin.browser.post(`/team/people/${admin.id}/reset`, { what: 'authenticator', ...proof(world, admin) })).status,
    ];
    expect(await tries()).toEqual([409, 409, 409, 409]);
    const invited = await addPerson(admin, { loginName: 'second', lastName: 'Dunmore', role: 'admin' });
    expect(await tries()).toEqual([409, 409, 409, 409]);
    expect((await admin.browser.post(`/team/people/${admin.id}/off`, { giveTo: null })).body.message).toBe('This is the only admin who can sign in. Make somebody else an admin first, and let them finish their sign-in.');
    expect((await admin.browser.get('/session')).status).toBe(200);
    expect((await people()).find((p) => p.id === admin.id)).toMatchObject({ role: 'admin', state: 'active', hasAuthenticator: true });
    await admin.browser.post(`/team/people/${invited.id}/off`, { giveTo: null });
  });

  it('is still there when two admins take the role from each other at the same moment', async () => {
    expect((await admin.browser.send('PATCH', `/team/people/${robin.id}`, { role: 'admin', ...proof(world, admin) })).status).toBe(200);
    const answers = await Promise.all([admin.browser.send('PATCH', `/team/people/${robin.id}`, { role: 'rep' }), robin.browser.send('PATCH', `/team/people/${admin.id}`, { role: 'rep' })]);
    // Whoever comes second is no admin any more at that moment, and changes nothing.
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 403]);
    expect(answers.find((answer) => answer.status === 403)!.body).toEqual({ message: 'Only an admin can do this.' });
    const admins = (await world.core.db.query<{ user_id: string }>("SELECT user_id FROM team_people WHERE role_id = 'admin' AND state = 'active'")).rows;
    expect(admins).toHaveLength(1);
    // Whoever kept the role gives it back as it was, for the tests that follow.
    if (admins[0]!.user_id === robin.id) {
      expect((await robin.browser.send('PATCH', `/team/people/${admin.id}`, { role: 'admin', ...proof(world, robin) })).status).toBe(200);
      expect((await admin.browser.send('PATCH', `/team/people/${robin.id}`, { role: 'rep' })).status).toBe(200);
    }
    expect((await people()).filter((p) => p.role === 'admin' && p.state === 'active').map((p) => p.loginName)).toEqual(['dana']);
  });

  it('may go once another admin can sign in, and then that one is the last', async () => {
    const second = await join(world, admin, { loginName: 'ellis', lastName: 'Elmhurst', role: 'admin' }, THIRD_PASSWORD);
    expect((await second.browser.post(`/team/people/${admin.id}/off`, { giveTo: null })).body.state).toBe('off');
    expect((await admin.browser.get('/session')).status).toBe(401);
    expect((await second.browser.post(`/team/people/${second.id}/off`, { giveTo: null })).status).toBe(409);
    // An admin is switched on again only with the password of whoever does it.
    expect(await second.browser.post(`/team/people/${admin.id}/on`)).toMatchObject({ status: 400, body: { errors: [{ field: 'password', code: 'NEEDED' }] } });
    expect((await second.browser.post(`/team/people/${admin.id}/on`, proof(world, second))).body.state).toBe('active');
    await signIn(world, admin, admin.browser);
    expect((await admin.browser.post(`/team/people/${second.id}/off`, { giveTo: null })).body.state).toBe('off');
  });

  it('is joined by another only with the password of the admin who does it, and the other admins find it behind the bell', async () => {
    const titles = async (userId: string): Promise<string[]> => (await world.core.db.query<{ title: string }>('SELECT title FROM crm_notices WHERE user_id = $1 ORDER BY id', [userId])).rows.map((row) => row.title);
    const frankie = { firstName: 'Frankie', lastName: 'Fernhill', loginName: 'frankie', email: '', title: '', phone: '', role: 'admin', managerId: null, apps: null };
    // A session that was left open is not enough: not for a new admin, and not for the role.
    const needed = { status: 400, body: { message: 'Type your password to do this.', errors: [{ field: 'password', code: 'NEEDED' }] } };
    expect(await admin.browser.post('/team/people', frankie)).toMatchObject(needed);
    expect(await admin.browser.send('PATCH', `/team/people/${robin.id}`, { role: 'admin' })).toMatchObject(needed);
    expect(await admin.browser.post('/team/people', { ...frankie, password: 'not the password at all' })).toMatchObject({ status: 400, body: { message: 'The password isn\'t right.' } });
    // A while after the last code of the app, one is asked too, and a wrong one is refused.
    world.clock.now = new Date(world.clock.now.getTime() + 6 * 60_000);
    expect(await admin.browser.send('PATCH', `/team/people/${robin.id}`, { role: 'admin', password: admin.password })).toMatchObject({ status: 400, body: { message: 'Type a code from your authenticator app too.', errors: [{ field: 'code', code: 'NEEDED' }] } });
    expect((await admin.browser.send('PATCH', `/team/people/${robin.id}`, { role: 'admin', password: admin.password, code: '000000' })).status).toBe(400);
    expect((await people()).filter((p) => p.role === 'admin' && p.state !== 'off').map((p) => p.loginName)).toEqual(['dana']);
    expect(await count(world, 'team_people', "login_name = 'frankie'")).toBe(0);
    // Everything else about a person needs no password.
    expect((await admin.browser.send('PATCH', `/team/people/${robin.id}`, { title: 'Account Executive', role: 'rep' })).status).toBe(200);

    const before = (await titles(robin.id)).length;
    const mine = (await titles(admin.id)).length;
    expect((await admin.browser.send('PATCH', `/team/people/${robin.id}`, { role: 'admin', ...proof(world, admin) })).status).toBe(200);
    // Right after a code the password is enough.
    const added = await admin.browser.post('/team/people', { ...frankie, password: admin.password });
    expect(added.status).toBe(200);
    const id = (added.body as { person: { id: string } }).person.id;
    // Robin is told of the new role, is an admin now and hears of the next one. Whoever did both is told as well: it may have been
    // somebody else at a computer they left open. A new person hears nothing before they have joined.
    expect((await titles(robin.id)).slice(before)).toEqual(['You have another role', 'A new admin was added']);
    expect((await titles(admin.id)).slice(mine)).toEqual(['You made somebody an admin', 'You added an admin']);
    expect((await world.core.db.query<{ text: string }>("SELECT text FROM crm_notices WHERE user_id = $1 AND title = 'You added an admin' ORDER BY id DESC LIMIT 1", [admin.id])).rows[0]!.text).toBe(
      'You added Frankie Fernhill to the team as an admin. If that wasn\'t you, somebody used a computer where you are signed in: change your password, sign out everywhere under Settings, My sign-in, and take the invitation back under Settings, People.',
    );
    expect(await titles(id)).toEqual([]);
    const text = (await world.core.db.query<{ text: string }>("SELECT text FROM crm_notices WHERE user_id = $1 AND title = 'A new admin was added'", [robin.id])).rows[0]!.text;
    expect(text).toBe('Dana Ashdown added Frankie Fernhill to the team as an admin. They can do everything once they have taken their invitation.');
    // A new invitation for somebody who will be an admin asks for the password too.
    expect((await admin.browser.post(`/team/people/${id}/invite`)).status).toBe(400);
    expect((await admin.browser.post(`/team/people/${id}/invite`, { password: admin.password })).status).toBe(200);
    // As they were, for the tests that follow. Robin is told again, and so is the other admin, who has not even joined yet.
    expect((await admin.browser.send('PATCH', `/team/people/${robin.id}`, { role: 'rep' })).status).toBe(200);
    expect((await titles(robin.id)).slice(before)).toEqual(['You have another role', 'A new admin was added', 'A new invitation was made', 'You have another role']);
    expect((await titles(id))).toEqual(['Somebody has another role']);
    expect((await titles(admin.id)).slice(mine)).toEqual(['You made somebody an admin', 'You added an admin', 'You made a new invitation']);
    expect((await admin.browser.post(`/team/people/${id}/off`, { giveTo: null })).body.state).toBe('off');
  });
});

describe('switching somebody off', () => {
  it('leaves their records where they are, or gives all of them to somebody else in the team', async () => {
    const [from, to] = [await join(world, admin, { loginName: 'finley', lastName: 'Fairlane', firstName: 'Finley' }), await join(world, admin, { loginName: 'gray', lastName: 'Glenwood', firstName: 'Gray' })];
    await world.core.db.query('UPDATE o_lead SET ownerid = $1 WHERE id IN (SELECT id FROM o_lead ORDER BY id LIMIT 3)', [from.id]);
    expect((await people()).find((p) => p.id === from.id)!.records).toBe(3);
    for (const giveTo of [from.id, 'a00000000000000000']) {
      expect(await admin.browser.post(`/team/people/${from.id}/off`, { giveTo })).toMatchObject({ status: 400, body: { message: 'The records can only go to somebody else who is in the team and not switched off.' } });
    }
    expect((await admin.browser.post(`/team/people/${from.id}/off`, { giveTo: 'nobody' })).status).toBe(400);
    expect((await from.browser.get('/session')).status).toBe(200);

    expect((await admin.browser.post(`/team/people/${from.id}/off`, {})).body).toMatchObject({ state: 'off', records: 3 });
    expect((await userOf(from.id))['IsActive']).toBe(false);
    expect((await from.browser.get('/session')).status).toBe(401);
    // Their records can still be given away afterwards, and switching off twice changes nothing.
    expect((await admin.browser.post(`/team/people/${from.id}/off`, { giveTo: null })).body).toMatchObject({ state: 'off', records: 3 });
    expect((await admin.browser.post(`/team/people/${from.id}/off`, { giveTo: to.id })).body).toMatchObject({ state: 'off', records: 0 });
    expect((await people()).find((p) => p.id === to.id)!.records).toBe(3);
    expect(await count(world, 'o_lead', 'ownerid = $1', [to.id])).toBe(3);
    const lines = (await admin.browser.get('/team/log?limit=3')).body.lines as { what: string; text: string }[];
    expect(lines.map((line) => [line.what, line.text])).toEqual([
      ['records-given', 'Dana Ashdown gave the 3 records of Finley Fairlane to Gray Glenwood.'], ['person-off', 'Dana Ashdown switched Finley Fairlane off.'], ['sign-in', 'Gray Glenwood set up their authenticator and signed in.'],
    ]);
    // Nobody who is switched off gets records.
    expect((await admin.browser.post(`/team/people/${to.id}/off`, { giveTo: from.id })).status).toBe(400);
    expect((await admin.browser.post(`/team/people/${from.id}/on`)).body).toMatchObject({ state: 'active', hasAuthenticator: true });
    expect((await userOf(from.id))['IsActive']).toBe(true);
    expect((await from.browser.get('/session')).status).toBe(401);
    expect(await (await signIn(world, from)).step()).toBe('in');
  });
});

describe('the history of the team', () => {
  it('is read by admins, the newest line first, in pages and by person or kind', async () => {
    const all = (await admin.browser.get('/team/log?limit=500')).body as { lines: { id: string; at: string; who: { id: string; name: string } | null; through: string | null; what: string; text: string; address: string | null }[]; more: boolean };
    expect(all.more).toBe(false);
    expect(all.lines.length).toBeGreaterThan(20);
    expect(all.lines.map((line) => Number(line.id))).toEqual([...all.lines.map((line) => Number(line.id))].sort((a, b) => b - a));
    expect(all.lines.at(-1)).toMatchObject({ what: 'team-on', who: { id: admin.id, name: 'Dana Ashdown' }, through: null, address: '127.0.0.1', text: 'Dana Ashdown turned team mode on and is its first admin.' });
    const first = (await admin.browser.get('/team/log?limit=5')).body;
    expect([first.lines.length, first.more]).toEqual([5, true]);
    const next = (await admin.browser.get(`/team/log?limit=5&before=${first.lines[4].id}`)).body;
    expect(next.lines.map((line: { id: string }) => line.id)).toEqual(all.lines.slice(5, 10).map((line) => line.id));
    const ofRobin = (await admin.browser.get(`/team/log?who=${robin.id}&limit=500`)).body.lines as { who: { id: string } }[];
    expect(ofRobin.length).toBeGreaterThan(0);
    expect(ofRobin.every((line) => line.who.id === robin.id)).toBe(true);
    expect(((await admin.browser.get('/team/log?what=person-off&limit=500')).body.lines as { what: string }[]).every((line) => line.what === 'person-off')).toBe(true);
    for (const query of ['what=made-up', 'who=x', 'limit=0', 'limit=501', 'before=abc']) expect((await admin.browser.get(`/team/log?${query}`)).status, query).toBe(400);
    expect((await robin.browser.get('/team/log')).status).toBe(403);
  });

  it('holds no password, code, token, key or secret, and nothing can change a line', async () => {
    const key = (await admin.browser.post('/team/ai-keys', { label: 'Desk', ...proof(world, admin) })).body.key as string;
    await admin.browser.post('/api/team/recovery-codes', { password: PASSWORD, code: codeOf(world, admin) });
    const text = JSON.stringify((await world.core.db.query('SELECT * FROM team_log')).rows);
    for (const secret of [PASSWORD, OTHER_PASSWORD, THIRD_PASSWORD, admin.secret, robin.secret, key, key.slice(4), admin.browser.cookies.get('sales-suite-session')!, robin.browser.cookies.get('sales-suite-session')!, ...admin.codes, ...robin.codes]) {
      expect(text).not.toContain(secret);
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect((await admin.browser.send(method, '/team/log', {})).status).toBe(404);
    expect((await admin.browser.send('DELETE', '/team/log/1')).status).toBe(404);
  });
});
