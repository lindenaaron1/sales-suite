import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addPerson, appCode, Browser, codeOf, join, later, OTHER_PASSWORD, PASSWORD, setUp, signIn, teamWorld, THIRD_PASSWORD, tokenOf, turnOn, type Member, type TeamWorld } from '../../../apps/sales/test/server/sign-in/world';
import { closeAfterRestore } from '../../../apps/sales/src/server/team/after-restore';
import { httpTransport } from '../../src/sales/api/http';
import { withOwnTabs } from '../../src/lib/rights';
import { createSettings } from '../../src/settings/api';
import { neededOf } from '../../src/settings/team/Prove';
import { draftOf } from '../../src/settings/team/Roles';
import { createTeamApi, type PersonValues, type Proof, type TeamApi } from '../../src/team/api';
import { door, DoorError } from '../../src/team/door';
import { keptFetch } from '../../src/team/guard';

// What the pages of the team ask, answered by the program's own server. The browser tests of these pages have made-up answers.
let world: TeamWorld;
let team: TeamApi;
const backups = mkdtempSync(path.join(tmpdir(), 'team-pages-'));
const network = globalThis.fetch;
/** Every question of the pages goes out from this browser. */
let here: Browser;
const at = async <T>(browser: Browser, work: () => Promise<T>): Promise<T> => {
  const before = here;
  here = browser;
  try { return await work(); } finally { here = before; }
};
const refused = async (work: () => Promise<unknown>): Promise<DoorError> => {
  try { await work(); } catch (error) { if (error instanceof DoorError) return error; throw error; }
  throw new Error('The server let it through.');
};
const code = (secret: string): string => { later(world); return appCode(secret, world.clock.now); };
/** What the window "Is it you?" does: where the server wants the password or a code first, the same goes out again with them. */
async function proved<T>(secret: string, work: (proof: Proof) => Promise<T>): Promise<T> {
  let proof: Proof = {};
  for (;;) {
    try { return await work(proof); } catch (error) {
      const needed = neededOf(error).filter((field) => proof[field] === undefined);
      if (needed.length === 0) throw error;
      proof = { ...proof, password: PASSWORD, ...(needed.includes('code') && { code: code(secret) }) };
    }
  }
}
const SAM: PersonValues = { firstName: 'Sam', lastName: 'Rowan', loginName: 'sam', email: 'sam@example.com', title: '', phone: '', role: 'rep', managerId: null, apps: ['Sales'] };

beforeAll(async () => {
  world = await teamWorld();
  here = new Browser(world);
  globalThis.fetch = async (input, init) => {
    const { method = 'GET', body, headers } = init ?? {};
    const answer = await here.ask(method, String(input), body === undefined || body === null ? undefined : String(body), headers as Record<string, string>);
    return new Response(answer.bytes as BodyInit, { status: answer.status, headers: Object.entries(answer.headers).filter(([name]) => name !== 'set-cookie').map(([name, value]): [string, string] => [name, String(value)]) });
  };
  team = createTeamApi(httpTransport());
});
afterAll(async () => { globalThis.fetch = network; await world.close(); rmSync(backups, { recursive: true, force: true }); });

it('goes the whole way of a team with the questions of the pages', async () => {
  // One person, who turns the team on and becomes the first admin.
  expect(await door.state()).toEqual({ mode: 'solo', step: 'in', team: null });
  expect(await team.office()).toMatchObject({ mode: 'solo', canTurnOn: true, computerName: 'FRONT-DESK' });
  expect(await team.earlier()).toEqual([]);
  const { address, secret, start } = await team.turnOn({ team: 'Harbor Supplies', name: 'Ann Lee', loginName: 'ann', password: PASSWORD, again: [] });
  expect(address).toMatch(/^otpauth:\/\/totp\//);
  await expect(team.confirmOn('000000', start)).rejects.toMatchObject({ status: 400, message: expect.stringContaining("This code isn't right.") });
  // A second window that started before or after this one can't go on with this start.
  await expect(team.confirmOn(code(secret), 'another-window')).rejects.toMatchObject({ status: 409 });
  const { codes } = await team.confirmOn(code(secret), start);
  expect(codes).toHaveLength(10);
  // Until the last button the program belongs to one person as before.
  expect(await door.state()).toEqual({ mode: 'solo', step: 'in', team: null });
  expect(await team.finishOn(start)).toMatchObject({ step: 'in' });
  expect(await door.state()).toEqual({ mode: 'office', step: 'in', team: 'Harbor Supplies' });
  const [ann] = await team.people();
  expect(ann).toMatchObject({ role: 'admin', state: 'active', invitedUntil: null });

  // The roles, the sharing and the order of the turns, saved as the pages send them.
  const view = await team.roles();
  const rep = view.roles.find((r) => r.id === 'rep')!;
  const draft = draftOf(rep);
  expect(await team.saveRole('rep', { ...draft, program: { ...draft.program, reports: !rep.program.reports } })).toMatchObject({ id: 'rep', program: { reports: !rep.program.reports } });
  expect((await team.share('Lead', 'read')).objects.find((o) => o.name.toLowerCase() === 'lead')).toMatchObject({ sharing: 'read' });
  // Some minutes after the last code the server wants the password and a code for both, named in one answer, as the window asks for them.
  later(world, 6 * 60_000);
  expect(neededOf(await team.share('Lead', 'edit').catch((error: unknown) => error))).toEqual(['password', 'code']);
  expect(neededOf(await team.saveRole('rep', draft).catch((error: unknown) => error))).toEqual(['password', 'code']);
  expect((await proved(secret, (proof) => team.share('Lead', 'edit', proof))).objects.find((o) => o.name.toLowerCase() === 'lead')).toMatchObject({ sharing: 'edit' });
  // Right after it nothing is asked.
  expect(await team.saveRole('rep', draft)).toMatchObject({ id: 'rep', program: { reports: rep.program.reports } });
  expect((await team.share('Lead', 'read')).objects.find((o) => o.name.toLowerCase() === 'lead')).toMatchObject({ sharing: 'read' });

  // Somebody new: the invitation is taken back, made again, and then used.
  const added = await team.add(SAM);
  expect(added.person).toMatchObject({ state: 'invited', invitedUntil: added.expiresAt });
  const sam = added.person.id;
  expect(await team.takeBack(sam)).toMatchObject({ state: 'invited', invitedUntil: null });
  await expect(team.takeBack(sam)).rejects.toMatchObject({ status: 409, message: 'This person has no open invitation: it was used already, or it is over.' });
  const theirs = new Browser(world);
  expect(await at(theirs, () => refused(() => door.invitation(tokenOf(added.text))))).toMatchObject({ status: 404, message: expect.stringContaining("This invitation can't be used.") });
  const token = tokenOf((await team.invite(sam)).text);
  let samSecret = '';
  await at(theirs, async () => {
    expect(await door.invitation(token)).toMatchObject({ team: 'Harbor Supplies', name: 'Sam Rowan', loginName: 'sam', what: 'join' });
    expect(await door.accept(token, THIRD_PASSWORD)).toMatchObject({ step: 'set-up' });
    samSecret = (await door.authenticator()).secret;
    await door.confirm(code(samSecret));
    // No page of an admin answers a rep, but their own do.
    await expect(team.people()).rejects.toMatchObject({ status: 403 });
    expect((await team.names()).map((n) => n.name).sort()).toEqual(['Ann Lee', 'Sam Rowan']);
    expect(await team.sessions()).toHaveLength(1);
  });
  expect(await team.saveTurns('Lead', { people: [sam, ann!.id], newOnes: true })).toMatchObject({ people: [sam, ann!.id], newOnes: true });

  // A record goes to somebody else, one to the next in turn.
  const lead = async (LastName: string): Promise<string> => (await here.post('/records/Lead', { values: { LastName, Company: 'Harbor Works', OwnerId: ann!.id }, allowDuplicate: true })).body.id;
  expect(await team.give('Lead', [await lead('Marsh')], sam)).toMatchObject({ given: 1, refused: 0 });
  expect((await team.giveInTurn('Lead', [await lead('Birch')])).given).toBe(1);
  expect((await team.people()).find((p) => p.id === sam)!.records).toBeGreaterThan(0);

  // Keys, sessions and one's own sign-in.
  const made = await proved(secret, (proof) => team.newAiKey('Laptop', proof));
  expect(await team.aiKeys(true)).toEqual([expect.objectContaining({ id: made.row.id, label: 'Laptop' })]);
  await team.cancelAiKey(made.row.id);
  expect(await team.aiKeys()).toEqual([]);
  expect((await door.recoveryCodes(PASSWORD, code(secret))).codes).toHaveLength(10);
  // Where somebody else is signed in an admin only sees; each person ends their own.
  const [session] = await team.sessions(sam);
  expect(session).toMatchObject({ current: false });
  await expect(team.endSession(session!.id)).rejects.toMatchObject({ status: 404 });
  await at(theirs, async () => {
    await team.endSession((await team.sessions())[0]!.id);
    expect(await door.state()).toMatchObject({ step: 'sign-in' });
  });

  // A wrong password, and a password that was reset: the phone stays as it is.
  expect(await at(theirs, () => refused(() => door.signIn('sam', 'something else')))).toMatchObject({ status: 400, message: "The name or the password isn't right." });
  const again = await proved(secret, (proof) => team.reset(sam, 'password', proof));
  expect(again.person).toMatchObject({ state: 'active', invitedUntil: again.expiresAt });
  await at(theirs, async () => {
    expect((await door.invitation(tokenOf(again.text))).what).toBe('password');
    expect(await door.accept(tokenOf(again.text), 'copper kettle on a windy hill')).toMatchObject({ step: 'second-step' });
    expect(await door.secondStep(code(samSecret))).toMatchObject({ step: 'in' });
    await door.signOut();
    expect(await door.state()).toMatchObject({ step: 'sign-in' });
  });

  // Off and on, the log, the main computer, and back to one person.
  expect(await team.off(sam, ann!.id)).toMatchObject({ state: 'off', records: 0 });
  expect(await team.on(sam)).toMatchObject({ state: 'active' });
  const log = await team.log({ what: 'invitation-taken-back', limit: 50 });
  expect(log.lines).toEqual([expect.objectContaining({ text: 'Ann Lee took back the invitation of Sam Rowan.' })]);
  expect(await team.keepAwake(true)).toMatchObject({ keepAwake: true });
  const joining = (await team.connection()).text;
  expect(joining).toMatch(/^SalesSuiteTeam/);
  // What an admin says at the main computer itself. This computer made the team, so nothing waits for an answer.
  expect(await team.mainComputerHere()).toMatchObject({ mode: 'office', waits: null });
  expect(await team.officeNetwork()).toMatchObject({ mode: 'office', waits: null });
  // Its note is whole, so "still the same computer" has nothing to answer, and a network that does not wait changes nothing.
  expect(await team.mainComputerHere(true, [{ card: 'Ethernet', address: '192.0.2.7', range: '192.0.2.0/24' }])).toMatchObject({ mode: 'office', waits: null });
  expect(await team.officeNetwork({ card: 'Ethernet', address: '192.0.2.7', range: '192.0.2.0/24' })).toMatchObject({ mode: 'office', waits: null });
  expect((await team.log({ what: 'office-changed', limit: 50 })).lines).toEqual([]);
  expect((await team.connection()).text).toBe(joining);
  // A new connection wants the password and a code once more. After it the text for joining is another one.
  await expect(team.newConnection('something else', code(secret))).rejects.toMatchObject({ status: 400, message: "The password isn't right." });
  expect((await team.connection()).text).toBe(joining);
  expect(await team.newConnection(PASSWORD, code(secret))).toMatchObject({ mode: 'office', computers: [] });
  expect((await team.connection()).text).not.toBe(joining);
  expect((await team.log({ what: 'office-changed', limit: 50 })).lines).toEqual([expect.objectContaining({ text: 'Ann Lee made a new connection for the team. Everybody has to leave the team, join again with a new text and sign in again.' })]);
  expect(await door.state()).toMatchObject({ step: 'in' });
  expect((await team.saveBackup({ folder: backups, hour: 19, keep: 14 })).backup).toMatchObject({ folder: backups, hour: 19, keep: 14 });
  await expect(team.turnOff('something else', code(secret))).rejects.toMatchObject({ status: 400, message: "The password isn't right." });
  await team.turnOff(PASSWORD, code(secret));
  expect(await door.state()).toEqual({ mode: 'solo', step: 'in', team: null });

  // Once more: whoever was in the team comes back only when they are ticked.
  expect(await team.earlier()).toEqual([{ id: sam, name: 'Sam Rowan', loginName: 'sam', role: rep.label, admin: false, state: 'active' }]);
  for (const [ticked, state] of [[[], 'off'], [[sam], 'active']] as const) {
    const next = await team.turnOn({ team: 'Harbor Supplies', name: 'Ann Lee', loginName: 'ann', password: PASSWORD, again: ticked });
    await team.confirmOn(code(next.secret), next.start);
    await team.finishOn(next.start);
    expect((await team.people()).find((p) => p.id === sam)).toMatchObject({ state });
    if (state === 'off') await team.on(sam, { password: PASSWORD, code: code(next.secret) });
    await team.turnOff(PASSWORD, code(next.secret));
  }
  await expect(team.finishOn('this-window')).rejects.toMatchObject({ status: 400, message: 'Turning team mode on was not started, or it took too long. Start it again.' });
});

describe('what a page counts on', () => {
  let ann: Member;
  beforeAll(async () => { ann = await turnOn(world); here = ann.browser; });
  const id = (rows: readonly { readonly id: string; readonly me?: boolean }[]): string | undefined => rows.find((r) => r.me)?.id;

  it('somebody without any app is told so by name, and gets no session view', async () => {
    const { token } = await addPerson(ann, { loginName: 'noapp', firstName: 'Nina', lastName: 'Holt', role: 'rep', apps: ['App_Builder'] });
    const theirs = new Browser(world);
    expect((await theirs.post('/api/team/invitation', { token, password: OTHER_PASSWORD })).status).toBe(200);
    await setUp(world, theirs);
    await at(theirs, async () => {
      expect(await door.state()).toMatchObject({ step: 'in' });
      expect((await theirs.get('/session')).status).toBe(403);
      expect((await team.names()).filter((n) => n.me).map((n) => n.name)).toEqual(['Nina Holt']);
    });
    expect(id(await team.names())).toBe(ann.id);
  });

  it('a wrong password that is typed is sent once, however often the person signs in again', async () => {
    const pat = await join(world, ann, { loginName: 'pat', firstName: 'Pat', lastName: 'Lind' });
    const statuses: number[] = [];
    let signIns = 0;
    const send = keptFetch(async (input, init) => {
      const answer = await pat.browser.ask(init?.method ?? 'GET', String(input), init?.body === undefined || init.body === null ? undefined : String(init.body), { 'content-type': 'application/json' });
      statuses.push(answer.status);
      return new Response(answer.bytes as BodyInit, { status: answer.status });
    }, {
      mode: () => 'office', lost: () => undefined, sinceAction: () => 0,
      signedOut: async () => { signIns += 1; later(world, 31 * 60_000); await signIn(world, pat, pat.browser); return 'again'; },
    });
    let last = 0;
    let typed = 0;
    while (last !== 401 && typed < 12) {
      typed += 1;
      last = (await send('/api/team/password', { method: 'PUT', body: JSON.stringify({ old: 'not my password at all', next: THIRD_PASSWORD }) })).status;
    }
    await vi.waitFor(async () => expect(await pat.browser.step()).toBe('in'));
    expect(statuses.length).toBe(typed);
    expect(signIns).toBe(1);
    // Half an hour went by for everybody.
    await signIn(world, ann, ann.browser);
  });

  it('the records of somebody who is switched off already go to somebody else with the same question', async () => {
    const sam = await join(world, ann, { loginName: 'sal', firstName: 'Sal', lastName: 'Rowan' });
    await sam.browser.post('/records/Lead', { values: { LastName: 'Marsh', Company: 'Harbor Works', OwnerId: sam.id }, allowDuplicate: true });
    expect(await team.off(sam.id, null)).toMatchObject({ state: 'off', records: 1 });
    expect(await team.off(sam.id, ann.id)).toMatchObject({ state: 'off', records: 0 });
  });

  it('a new phone: the password and a code of the old one, or a recovery code', async () => {
    const rita = await join(world, ann, { loginName: 'rita', firstName: 'Rita', lastName: 'Moss' });
    await at(rita.browser, async () => {
      expect(await refused(() => door.authenticator({ password: 'something else', code: codeOf(world, rita) }))).toMatchObject({ status: 400, message: "The password isn't right." });
      expect((await refused(() => door.authenticator({ password: rita.password }))).status).toBe(400);
      let made = await door.authenticator({ password: rita.password, code: codeOf(world, rita) });
      const first = await door.confirm(code(made.secret));
      expect(first.codes).toHaveLength(10);
      made = await door.authenticator({ password: rita.password, code: first.codes[0]! });
      expect((await door.confirm(code(made.secret))).codes).toHaveLength(10);
      expect(await door.state()).toMatchObject({ step: 'in' });
    });
  });

  it('the time after which everybody is signed out, chosen by an admin', async () => {
    const settings = createSettings(httpTransport());
    expect((await settings.session()).settings?.['sign-out-after-minutes']).toBe(30);
    await settings.keep('sign-out-after-minutes', 120);
    expect((await settings.session()).settings?.['sign-out-after-minutes']).toBe(120);
  });

  it('after a restore an admin looks at the people first, and then the others get in', async () => {
    const eva = await join(world, ann, { loginName: 'eva', firstName: 'Eva', lastName: 'Lind' });
    const ivo = await join(world, ann, { loginName: 'ivo', firstName: 'Ivo', lastName: 'Marsh' });
    expect(await team.afterRestore()).toBeNull();
    expect(await door.state()).not.toHaveProperty('afterRestore');
    await closeAfterRestore(world.core, '2026-12-01T08:00:00.000Z', null, world.clock.now);
    await signIn(world, ann, ann.browser);
    expect(await door.state()).toMatchObject({ step: 'in', afterRestore: true });
    const view = await team.afterRestore();
    expect(view).toMatchObject({ backupMadeAt: '2026-12-01T08:00:00.000Z' });
    expect(view!.people.map((p) => p.id)).toEqual(expect.arrayContaining([ann.id, eva.id, ivo.id]));
    // The page finds one's own line with the id of the session.
    expect((await createSettings(httpTransport()).session()).user.id).toBe(ann.id);
    expect(await team.lookedAtPeople([ivo.id])).toMatchObject({ switchedOff: 1 });
    expect(await door.state()).not.toHaveProperty('afterRestore');
    await expect(team.lookedAtPeople([])).rejects.toMatchObject({ status: 409 });
    await signIn(world, eva, eva.browser);
    expect(await at(ivo.browser, () => refused(() => door.signIn('ivo', ivo.password)))).toMatchObject({ status: 400 });
  });

  it('without the right to reports the server refuses them, and the session says so', async () => {
    const rep = (await team.roles()).roles.find((r) => r.id === 'rep')!;
    const { objects, program } = draftOf(rep);
    await team.saveRole('rep', { objects, program: { ...program, reports: false } });
    const tom = await join(world, ann, { loginName: 'tom', firstName: 'Tom', lastName: 'Vale' });
    const { body: session } = await tom.browser.get('/session');
    expect((await tom.browser.get('/reports')).status).toBe(403);
    expect(session.tabs.map((t: { label: string }) => t.label)).toEqual(expect.arrayContaining(['Reports', 'Dashboards']));
    const labels = withOwnTabs(session, 'office').tabs.map((t: { label: string }) => t.label);
    expect(labels).toContain('Leads');
    expect(labels.filter((l: string) => /Reports|Dashboards/.test(l))).toEqual([]);
    expect(withOwnTabs((await ann.browser.get('/session')).body, 'office').tabs.length).toBeGreaterThan(labels.length);
  });
});
