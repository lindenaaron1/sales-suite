import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GiveResult, RolesView, TurnsView } from '@sales-suite/platform/team-api';
import type { SessionView } from '@sales-suite/platform/api';
import { allRoutes } from '../../src/server/routes/index.js';
import { teamWorld, type Person, type TeamWorld } from './world.js';

/** Roles, sharing, giving records to somebody, turns, and apps that are on for some people only. */
let world: TeamWorld;

beforeAll(async () => { world = await teamWorld(); }, 180_000);
afterAll(() => world.close());

const lead = (name: string, owner: Person): Promise<string> => world.make('Lead', { LastName: name, Company: `${name} Co` }, owner);
const ownerOf = async (id: string): Promise<string> => (await world.as('ada').good('GET', `/records/Lead/${id}?fields=OwnerId`)).values.OwnerId;
const REP = { others: { see: true, create: true, edit: true, delete: true, import: false, export: false }, program: { builder: false, reports: true, transfer: false } };

describe('roles and sharing', () => {
  it('are shown and changed by admins only', async () => {
    for (const who of ['ma', 'a1'] as const) {
      expect((await world.as(who).call('GET', '/team/roles')).status).toBe(403);
      expect((await world.as(who).call('PUT', '/team/roles/rep', { objects: {}, ...REP })).status).toBe(403);
      expect((await world.as(who).call('PUT', '/team/sharing/Lead', { sharing: 'edit' })).status).toBe(403);
    }
    const view: RolesView = await world.as('ada').good('GET', '/team/roles');
    expect(view.roles.map((role) => [role.id, role.admin])).toEqual([['admin', true], ['manager', false], ['rep', false]]);
    expect(view.objects.find((o) => o.name === 'Lead')).toMatchObject({ sharing: 'private', follows: [] });
    expect(view.objects.find((o) => o.name === 'Account')).toMatchObject({ sharing: 'read' });
  });

  it('refuse what makes no sense, in a sentence', async () => {
    const ada = world.as('ada');
    expect((await ada.call('PUT', '/team/roles/admin', { objects: {}, ...REP })).status).toBe(409);
    expect((await ada.call('PUT', '/team/roles/nobody', { objects: {}, ...REP })).status).toBe(404);
    const blind = await ada.call('PUT', '/team/roles/rep', { objects: { Lead: { see: false, edit: true } }, ...REP });
    expect(blind.status).toBe(400);
    expect(blind.body.message).toMatch(/can't be seen/);
    expect((await ada.call('PUT', '/team/roles/rep', { objects: { Nothing__c: { see: true } }, ...REP })).status).toBe(400);
    expect((await ada.call('PUT', '/team/roles/rep', { objects: { Lead: { see: true, fly: true } }, ...REP })).status).toBe(400);
    expect((await ada.call('PUT', '/team/sharing/Lead', { sharing: 'everything' })).status).toBe(400);
    const view: RolesView = await ada.good('GET', '/team/roles');
    const follower = view.objects.find((o) => o.sharing === null)!;
    expect(follower).toBeTruthy();
    expect((await ada.call('PUT', `/team/sharing/${follower.name}`, { sharing: 'read' })).status).toBe(409);
    expect((await ada.call('PUT', '/team/sharing/Nothing__c', { sharing: 'read' })).status).not.toBe(200);
  });

  it('hold from the next request on, and are written down without a word of any record', async () => {
    const mine = await lead('Rolefield', 'a1');
    const theirs = await lead('Sharewell', 'b1');
    const [ada, a1] = [world.as('ada'), world.as('a1')];
    await world.written();

    // A role without the object: it is not there for them, in the words of an object that never was.
    await ada.good('PUT', '/team/roles/rep', { objects: { Lead: { see: false } }, ...REP });
    const closed = await a1.call('GET', `/records/Lead/${mine}`);
    const never = await a1.call('GET', `/records/Nothing__c/${mine}`);
    expect(closed.status).toBe(404);
    expect(closed.body).toEqual(never.body);
    for (const [method, path, body] of [
      ['POST', '/query', { object: 'Lead', fields: ['LastName'] }], ['POST', '/records/Lead', { values: { LastName: 'New', Company: 'New Co' } }],
      ['PATCH', `/records/Lead/${mine}`, { values: { LastName: 'Other' } }], ['DELETE', `/records/Lead/${mine}`, undefined], ['GET', '/describe/Lead', undefined],
    ] as const) {
      expect((await a1.call(method, path, body)).status, `${method} ${path}`).not.toBe(200);
    }
    const session: SessionView = await a1.good('GET', '/session');
    expect(session.user.permissions).toContain('Lead.none');
    expect(session.user.permissions).not.toContain('Lead.see');
    expect(JSON.stringify(await a1.good('GET', '/search?q=Rolefield'))).not.toContain('Rolefield');

    // Reading without changing.
    await ada.good('PUT', '/team/roles/rep', { objects: { Lead: { see: true } }, ...REP });
    expect((await a1.call('GET', `/records/Lead/${mine}`)).status).toBe(200);
    expect((await a1.call('PATCH', `/records/Lead/${mine}`, { values: { LastName: 'Other' } })).status).toBe(403);
    expect((await a1.call('DELETE', `/records/Lead/${mine}`)).status).toBe(403);
    expect((await a1.call('POST', '/records/Lead', { values: { LastName: 'New', Company: 'New Co' } })).status).toBe(403);
    await ada.good('PUT', '/team/roles/rep', { objects: {}, ...REP });
    expect((await a1.call('PATCH', `/records/Lead/${mine}`, { values: { LastName: 'Rolefield' } })).status).toBe(200);

    // Sharing: read, then edit, then private again.
    expect((await a1.call('GET', `/records/Lead/${theirs}`)).status).toBe(404);
    await ada.good('PUT', '/team/sharing/Lead', { sharing: 'read' });
    expect((await a1.call('GET', `/records/Lead/${theirs}`)).status).toBe(200);
    expect((await a1.call('PATCH', `/records/Lead/${theirs}`, { values: { Company: 'Mine Co' } })).status).toBe(403);
    await ada.good('PUT', '/team/sharing/Lead', { sharing: 'edit' });
    expect((await a1.call('PATCH', `/records/Lead/${theirs}`, { values: { Company: 'Shared Co' } })).status).toBe(200);
    expect((await a1.call('DELETE', `/records/Lead/${theirs}`)).status).toBe(403);
    // Saying the same again changes nothing and writes nothing.
    await ada.good('PUT', '/team/sharing/Lead', { sharing: 'edit' });
    await ada.good('PUT', '/team/sharing/Lead', { sharing: 'private' });
    expect((await a1.call('GET', `/records/Lead/${theirs}`)).status).toBe(404);

    const lines = await world.written();
    expect(lines.map((line) => line.what)).toEqual(['role-changed', 'role-changed', 'role-changed', 'sharing-changed', 'sharing-changed', 'sharing-changed']);
    expect(lines.every((line) => line.who === world.id.ada)).toBe(true);
    expect(lines[0]!.text).toContain('Lead');
    expect(lines[3]!.text).toBe('Lead: private -> read');
    for (const line of lines) for (const word of ['Rolefield', 'Sharewell', mine, theirs]) expect(line.text).not.toContain(word);
  });
});

describe('giving records to somebody', () => {
  it('is for one\'s own records; those of others need the right to give records away', async () => {
    const [mine, theirs, beside] = [await lead('Giveaway', 'a1'), await lead('Keepsake', 'b1'), await lead('Sidestep', 'a2')];
    const first: GiveResult = await world.as('a1').good('POST', '/team/give', { object: 'Lead', ids: [mine, theirs, beside], to: world.id.a2 });
    expect(first).toMatchObject({ given: 1, refused: 2 });
    expect(first.by).toEqual([{ id: world.id.a2, name: expect.stringContaining('A2'), records: 1 }]);
    expect(JSON.stringify(first)).not.toContain(theirs);
    expect([await ownerOf(mine), await ownerOf(theirs), await ownerOf(beside)]).toEqual([world.id.a2, world.id.b1, world.id.a2]);

    // What was given away is gone for the giver, and can't be taken back.
    expect((await world.as('a1').call('GET', `/records/Lead/${mine}`)).status).toBe(404);
    expect(await world.as('a1').good('POST', '/team/give', { object: 'Lead', ids: [mine], to: world.id.a1 })).toMatchObject({ given: 0, refused: 1 });
    expect((await world.as('a1').call('PATCH', `/records/Lead/${beside}`, { values: { OwnerId: world.id.a1 } })).status).toBe(404);

    // A rep takes nothing from a colleague, a manager gives within their team, and not what is another team's.
    expect(await world.as('ma').good('POST', '/team/give', { object: 'Lead', ids: [mine, theirs], to: world.id.a1 })).toMatchObject({ given: 1, refused: 1 });
    expect([await ownerOf(mine), await ownerOf(theirs)]).toEqual([world.id.a1, world.id.b1]);
  });

  it('goes to nobody who can\'t take it: somebody who was switched off, or whose role has no such records', async () => {
    const mine = await lead('Staying', 'a1');
    expect(await world.as('a1').good('POST', '/team/give', { object: 'Lead', ids: [mine], to: world.id.off })).toMatchObject({ given: 0, refused: 1 });
    expect(await world.as('ada').good('POST', '/team/give', { object: 'Lead', ids: [mine], to: world.id.off })).toMatchObject({ given: 0, refused: 1 });
    expect((await world.as('a1').call('POST', '/team/give', { object: 'Lead', ids: [mine], to: '005000000000000ZZZ' })).body).toMatchObject({ given: 0, refused: 1 });
    expect(await ownerOf(mine)).toBe(world.id.a1);
    // By saving the record itself it is the same rule.
    expect((await world.as('a1').call('PATCH', `/records/Lead/${mine}`, { values: { OwnerId: world.id.off } })).status).not.toBe(200);
    expect(await ownerOf(mine)).toBe(world.id.a1);
    expect((await world.as('a1').call('POST', '/team/give', { object: 'Nothing__c', ids: [mine], to: world.id.a2 })).status).toBe(404);
  });

  it('writes down how many went to whom, never which', async () => {
    const mine = await lead('Logwood', 'a1');
    await world.written();
    await world.as('a1').good('POST', '/team/give', { object: 'Lead', ids: [mine], to: world.id.a2 });
    await world.as('a1').good('POST', '/team/give', { object: 'Lead', ids: [mine], to: world.id.a2 });
    const lines = await world.written();
    expect(lines.map((line) => line.what)).toEqual(['records-given']);
    expect(lines[0]!.who).toBe(world.id.a1);
    expect(lines[0]!.text).toMatch(/^Lead: 1 to /);
    expect(lines[0]!.text).not.toContain('Logwood');
    expect(lines[0]!.text).not.toContain(mine);
  });
});

describe('taking turns', () => {
  it('is set by an admin, with people who work here', async () => {
    const list = { people: [world.id.a1, world.id.a2], newOnes: true };
    expect((await world.as('ma').call('PUT', '/team/turns/Lead', list)).status).toBe(403);
    expect((await world.as('ada').call('PUT', '/team/turns/Lead', { people: [world.id.a1, world.id.off], newOnes: true })).status).toBe(400);
    const set: TurnsView = await world.as('ada').good('PUT', '/team/turns/Lead', list);
    expect(set).toEqual({ people: [world.id.a1, world.id.a2], newOnes: true, next: world.id.a1 });
    expect(await world.as('a1').good('GET', '/team/turns/Lead')).toEqual(set);
    expect((await world.as('a1').call('GET', '/team/turns/Nothing__c')).status).toBe(404);
  });

  it('gives a new record without a chosen owner to the next one; a chosen owner stays', async () => {
    const ma = world.as('ma');
    const made: string[] = [];
    for (const name of ['One', 'Two', 'Three']) made.push((await ma.good('POST', '/records/Lead', { values: { LastName: `Turn ${name}`, Company: 'Turning Co' } })).id);
    expect(await Promise.all(made.map(ownerOf))).toEqual([world.id.a1, world.id.a2, world.id.a1]);
    const kept = (await ma.good('POST', '/records/Lead', { values: { LastName: 'Turn Mine', Company: 'Turning Co', OwnerId: world.id.ma } })).id;
    expect(await ownerOf(kept)).toBe(world.id.ma);
    expect((await world.as('ada').good('GET', '/team/turns/Lead')).next).toBe(world.id.a2);
    // What the server makes by itself is not handed round.
    expect(await ownerOf(await lead('Turn Server', 'b1'))).toBe(world.id.b1);
  });

  it('hands a list round on request, leaving out whoever was switched off since', async () => {
    const ids = [await lead('Round One', 'ada'), await lead('Round Two', 'ada'), await lead('Round Three', 'ada')];
    await world.set('a2', { state: 'off' });
    const result: GiveResult = await world.as('ada').good('POST', '/team/give-in-turn', { object: 'Lead', ids });
    expect(result).toMatchObject({ given: 3, refused: 0, by: [{ id: world.id.a1, records: 3 }] });
    await world.set('a2', { state: 'active' });
    const again: GiveResult = await world.as('ada').good('POST', '/team/give-in-turn', { object: 'Lead', ids: ids.slice(0, 2) });
    expect(again.by.map((one) => one.id).sort()).toEqual([world.id.a1, world.id.a2].sort());
    // A rep hands round only what is theirs.
    const [own, foreign] = [await lead('Round Mine', 'b1'), await lead('Round Theirs', 'b2')];
    expect(await world.as('b1').good('POST', '/team/give-in-turn', { object: 'Lead', ids: [own, foreign] })).toMatchObject({ given: 1, refused: 1 });
    expect(await ownerOf(foreign)).toBe(world.id.b2);
    await world.as('ada').good('PUT', '/team/turns/Lead', { people: [], newOnes: false });
  });
});

describe('the names of the people', () => {
  it('are given to everybody, with who is below them, and nothing more', async () => {
    const forManager: { id: string; name: string; active: boolean; inTeam: boolean }[] = await world.as('ma').good('GET', '/team/names');
    const of = (who: Person) => forManager.find((one) => one.id === world.id[who])!;
    expect([of('a1').inTeam, of('a2').inTeam, of('b1').inTeam, of('ada').inTeam, of('ma').inTeam]).toEqual([true, true, false, false, false]);
    expect([of('off').active, of('a1').active]).toEqual([false, true]);
    expect(Object.keys(of('a1')).sort()).toEqual(['active', 'id', 'inTeam', 'name']);
    const forRep: typeof forManager = await world.as('a1').good('GET', '/team/names');
    expect(forRep).toHaveLength(forManager.length);
    expect(forRep.some((one) => one.inTeam)).toBe(false);
  });
});

describe('an app that is on for some people only', () => {
  let boat: string;

  beforeAll(async () => {
    const ada = world.as('ada');
    await ada.good('POST', '/builder/objects', { name: 'Boat__c', label: 'Boat', pluralLabel: 'Boats', nameField: { type: 'Text', label: 'Boat Name' }, allowActivities: true });
    await ada.good('POST', '/builder/designs', { kind: 'app', name: 'Harbor', label: 'Harbor', body: { label: 'Harbor', tabs: ['Boat__c'] } });
    boat = await world.make('Boat__c', { Name: 'Made-up boat' }, 'a2');
    await world.set('a2', { apps: ['Sales'] });
    await world.set('b1', { apps: ['Harbor'] });
  }, 120_000);

  it('is not there for the others: its records, its object and the app itself, in the words of what never was', async () => {
    const a2 = world.as('a2');
    for (const [method, path, never, body] of [
      ['GET', `/records/Boat__c/${boat}`, `/records/Nothing__c/${boat}`, undefined],
      ['GET', '/describe/Boat__c', '/describe/Nothing__c', undefined],
      ['PATCH', `/records/Boat__c/${boat}`, `/records/Nothing__c/${boat}`, { values: { Name: 'Mine' } }],
      ['DELETE', `/records/Boat__c/${boat}`, `/records/Nothing__c/${boat}`, undefined],
      ['GET', '/session?app=Harbor', '/session?app=Nothing', undefined],
    ] as const) {
      const [closed, unknown] = [await a2.call(method, path, body), await a2.call(method, never, body)];
      expect(closed.status, `${method} ${path}`).toBe(unknown.status);
      expect(closed.status, `${method} ${path}`).not.toBe(200);
      expect(JSON.stringify(closed.body).replaceAll('Boat__c', 'X').replaceAll('Harbor', 'X'), `${method} ${path}`).toBe(JSON.stringify(unknown.body).replaceAll('Nothing__c', 'X').replaceAll('Nothing', 'X'));
    }
    const [listed, unknown] = [await a2.call('POST', '/query', { object: 'Boat__c', fields: ['Name'] }), await a2.call('POST', '/query', { object: 'Nothing__c', fields: ['Name'] })];
    expect(listed.status).toBe(unknown.status);
    expect(listed.status).not.toBe(200);
    expect(JSON.stringify(listed.body).replaceAll('Boat__c', 'X')).toBe(JSON.stringify(unknown.body).replaceAll('Nothing__c', 'X'));
    const session: SessionView = await a2.good('GET', '/session');
    expect(session.apps.map((app) => app.name)).not.toContain('Harbor');
    expect(JSON.stringify(session)).not.toContain('Boat__c.see');
    expect(JSON.stringify(await a2.good('GET', '/search?q=Made-up'))).not.toContain('Made-up boat');
    expect(JSON.stringify(await a2.good('GET', '/apps/own'))).not.toContain('Harbor');
    // The others have it.
    expect((await world.as('a1').call('GET', '/session?app=Harbor')).status).toBe(200);
    expect((await world.as('ma').call('GET', `/records/Boat__c/${boat}`)).status).toBe(200);
  });

  it('is answered at every address that names an object as an object that never was', async () => {
    const a2 = world.as('a2');
    const at = (path: string, object: string): string => path.replace(':object', object).replace(/:(id|recordId)\b/g, boat).replace(/:\w+/g, 'Name');
    const told: string[] = [];
    const answers = new Map<number, number>();
    const routes = allRoutes(world.core, null).filter((route) => route.path.includes(':object'));
    expect(routes.length).toBeGreaterThan(20);
    for (const { method, path } of routes) {
      const body = method === 'GET' || method === 'DELETE' ? undefined : {};
      const [closed, never] = [await a2.call(method, at(path, 'Boat__c'), body), await a2.call(method, at(path, 'Nothing__c'), body)];
      const [one, other] = [JSON.stringify(closed.body).replaceAll('Boat__c', 'X'), JSON.stringify(never.body).replaceAll('Nothing__c', 'X')];
      answers.set(closed.status, (answers.get(closed.status) ?? 0) + 1);
      if (closed.status === 200 || closed.status !== never.status || one !== other) told.push(`${method} ${path}: ${closed.status} ${one.slice(0, 160)} | ${never.status} ${other.slice(0, 160)}`);
    }
    expect(told).toEqual([]);
    // Most of them are not refused for another reason before the object is looked at.
    expect(answers.get(404) ?? 0, JSON.stringify([...answers])).toBeGreaterThan(routes.length / 2);
  });

  it('is the whole program for somebody who has nothing else', async () => {
    const b1 = world.as('b1');
    const session: SessionView = await b1.good('GET', '/session');
    expect(session.apps.map((app) => app.name)).toEqual(['Harbor']);
    expect(session.app.name).toBe('Harbor');
    expect((await b1.call('GET', '/session?app=Sales')).status).toBe(404);
    const made = await b1.good('POST', '/records/Boat__c', { values: { Name: 'My own boat' } });
    expect((await b1.call('GET', `/records/Boat__c/${made.id}`)).status).toBe(200);
    const mine = await lead('Harborless', 'b1');
    const [closed, never] = [await b1.call('GET', `/records/Lead/${mine}`), await b1.call('GET', `/records/Nothing__c/${mine}`)];
    expect(closed.status).toBe(404);
    expect(JSON.stringify(closed.body)).toBe(JSON.stringify(never.body));
    await world.set('a2', { apps: null });
    await world.set('b1', { apps: null });
  });
});
