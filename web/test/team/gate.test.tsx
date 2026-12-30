// @vitest-environment jsdom
import { act } from 'react';
import { useNavigate, type NavigateFunction } from 'react-router-dom';
import { beforeAll, expect, it, vi } from 'vitest';

/** The other tabs of the browser: what this one tells them, and what one of them tells it. */
const tabs = vi.hoisted(() => {
  const all = { told: [] as unknown[], tell: (_: unknown): void => undefined };
  window.BroadcastChannel = class {
    set onmessage(hear: (event: { data: unknown }) => void) { all.tell = (data) => hear({ data }); }
    postMessage(data: unknown): void { all.told.push(data); }
  } as unknown as typeof BroadcastChannel;
  return all;
});

import type { SessionView } from '../../../packages/platform/src/api.js';
import type { TeamState } from '../../../packages/platform/src/team-api.js';
import { App } from '../../src/App';
import { useUnsaved } from '../../src/lib/unsaved';
import { Gate } from '../../src/team/Gate';
import { installTeam, loadMe, signedIn, teamNow } from '../../src/team/store';
import { Steps } from '../../src/team/Steps';
import { box, buttons, draw, press, SESSION, type, wait } from '../dom';

// Who is let in, and what a page does when that changes. One program behind it, whose answers the tests change.
const OFFICE: TeamState = { mode: 'office', step: 'in', team: 'Harbor Supplies' };
const server = {
  state: null as TeamState | null, status: 404, session: { ...SESSION, user: { ...SESSION.user, name: 'Ann Lee' }, can: { sales: true, builder: true, importExport: true } } as SessionView | null,
  names: [{ id: '1', name: 'Ann Lee', active: true }, { id: '2', name: 'Nina Holt', active: true, me: true }],
  refuse: false, sessionStatus: 403,
  restored: null as unknown, off: null as unknown,
  /** What the program wants typed before it takes the look at the people after a restore. */
  proof: [] as string[],
};
const answer = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const respond = (path: string, body: unknown): Response => {
  if (path === '/api/team/state') return server.state ? answer(200, server.state) : answer(server.status, {});
  if (path === '/api/team/authenticator') return answer(200, { address: 'otpauth://totp/Example?secret=JBSWY3DPEHPK3PXP', secret: 'JBSWY3DPEHPK3PXP' });
  if (path === '/api/team/authenticator/confirm') { server.state = OFFICE; return answer(200, { codes: ['AAAA-1111', 'BBBB-2222'] }); }
  if (path === '/api/team/invitation/look') return answer(404, { message: 'Gone.' });
  if (path === '/api/team/claim') return answer(200, { step: 'set-up' });
  if (server.refuse || !server.state) return answer(401, { message: 'Sign in first.' });
  if (path === '/api/crm/session') return server.session ? answer(200, server.session) : answer(server.sessionStatus, { message: 'No app is open to you yet. Ask an admin of your team.' });
  if (path === '/api/crm/team/names') return answer(200, server.names);
  if (path === '/api/crm/team/sessions') return answer(200, []);
  if (path === '/api/crm/team/after-restore') return answer(200, server.restored);
  if (path === '/api/crm/team/roles') return answer(200, { roles: [{ id: 'rep', label: 'Rep' }], objects: [] });
  if (path === '/api/crm/team/after-restore/seen') {
    const sent = JSON.parse(String(body)) as Record<string, unknown>;
    const missing = server.proof.filter((field) => sent[field] === undefined);
    if (missing.length > 0) return answer(400, { message: 'Type your password and a code from your authenticator app to do this.', errors: missing.map((field) => ({ field, code: 'NEEDED', message: 'Type it.' })) });
    server.off = sent; server.restored = null; server.state = OFFICE;
    return answer(200, { ok: true, switchedOff: 1 });
  }
  return answer(200, {});
};
const text = (): string => document.body.textContent ?? '';
const tell = async (data: unknown): Promise<void> => { await act(async () => tabs.tell(data)); await wait(); };
/** The page would be loaded anew, which jsdom says and doesn't do. */
let loads = 0;
(globalThis as unknown as { readonly jsdom: { readonly virtualConsole: { on(what: string, hear: (error: Error) => void): void } } }).jsdom.virtualConsole.on('jsdomError', (error) => { if (/navigation/.test(error.message)) loads += 1; });

const Work = ({ unsaved = false }: { readonly unsaved?: boolean }) => { useUnsaved(unsaved); return <p>The work of the day</p>; };
const open = (unsaved = false): Promise<void> => draw(<Gate><Work unsaved={unsaved} /></Gate>);
let navigate: NavigateFunction;
const Address = () => { navigate = useNavigate(); return null; };
const goTo = async (address: string): Promise<void> => { await act(async () => { void navigate(address); }); await wait(); };

beforeAll(() => {
  window.fetch = async (input, init) => respond(String(input), init?.body);
  installTeam();
});

it('takes an address that isn\'t found for no answer, and not for a program of one person', async () => {
  await open();
  expect(text()).not.toContain('The work of the day');
  expect(text()).toContain("Waiting for your team's computer");
  server.state = { mode: 'solo', step: 'in', team: null };
  await press(buttons('Look Now')[0]);
  expect(text()).toContain('The work of the day');
});

it('leaves new recovery codes where they are when another tab finishes its sign-in', async () => {
  server.state = { ...OFFICE, step: 'set-up' };
  await act(() => signedIn());
  // Whoever reads it on the phone itself has no second camera.
  expect(document.querySelector('a[href^="otpauth://"]')?.textContent).toBe('Open it in the app here');
  await type(box('The six figures that the app shows now'), '123456');
  await press(buttons('Go On')[0]);
  expect(text()).toContain('BBBB-2222');
  await tell('changed');
  expect(text()).toContain('BBBB-2222');
  await press(document.querySelector('input[type=checkbox]')!);
  await press(buttons('Open Sales Suite')[0]);
  expect(text()).toContain('The work of the day');
  server.state = { mode: 'solo', step: 'in', team: null };
  await tell('changed');
  expect(teamNow().state?.mode).toBe('solo');
});

it('hears of it when another tab makes a team of it', async () => {
  server.state = { ...OFFICE, step: 'set-up' };
  await tell('changed');
  expect(teamNow().state?.mode).toBe('solo');
  server.state = OFFICE;
  await tell('changed');
  expect(teamNow()).toMatchObject({ state: OFFICE, me: { user: { name: 'Ann Lee' } } });
  expect(text()).toContain('The work of the day');
});

it('shows a page of its own to somebody for whom no app is switched on, and opens by itself afterwards', async () => {
  const { session } = server;
  server.session = null;
  await act(() => signedIn());
  await open();
  expect(text()).toContain("You can't open any app yet");
  expect(text()).toContain('You are signed in as Nina Holt, but no app is switched on for you. Ask an admin of your team.');
  expect(text()).not.toContain('The work of the day');
  expect(buttons('Sign Out')).toHaveLength(1);
  // The own password and phone are theirs without an app too.
  await press(buttons('My Sign-In')[0]);
  await vi.waitFor(() => expect(buttons('Set Up a New Phone')).toHaveLength(1));
  expect(box('Present password')).toBeTruthy();
  // New recovery codes could stand here, so an app that is switched on now takes the page away only when they go back.
  server.session = session;
  await act(() => loadMe());
  expect(buttons('Set Up a New Phone')).toHaveLength(1);
  server.session = null;
  await press(buttons('Back')[0]);
  expect(text()).toContain("You can't open any app yet");
  server.session = session;
  await press(buttons('Look Again')[0]);
  expect(text()).toContain('The work of the day');
});

it('asks again who is signed in when the program could not say it, and offers a button meanwhile', async () => {
  const { session } = server;
  Object.assign(server, { session: null, sessionStatus: 500 });
  await act(() => signedIn());
  await draw(<Gate><App /></Gate>);
  expect(text()).toContain('Sales Suite could not be opened.');
  expect(buttons('Try Again')).toHaveLength(1);
  Object.assign(server, { session: { ...session, can: { sales: false, builder: false, importExport: false } }, sessionStatus: 403 });
  // Nobody presses anything.
  await vi.waitFor(() => expect(text()).toContain('There is no app here for you yet.'), { timeout: 15_000, interval: 200 });
  server.session = session;
  await act(() => loadMe());
}, 30_000);

it('opens another invitation in the tab that shows one already', async () => {
  await draw(<><Address /><Gate><Work /></Gate></>);
  await goTo('/invitation');
  expect(text()).toContain('Open the invitation again from the message your admin sent');
  await goTo('/invitation#tok-1');
  expect(text()).toContain("This invitation can't be used any more.");
  await open();
});

it('says that the computer is away, and not "sign in", when nobody answers after a refusal', async () => {
  server.refuse = true;
  server.state = null;
  server.status = 503;
  let got: number | null = null;
  void window.fetch('/api/crm/notices').then((res) => { got = res.status; });
  await wait(100);
  expect(teamNow()).toMatchObject({ over: null, away: {} });
  expect(text()).toContain("The main computer doesn't answer.");
  expect(got).toBeNull();
  // It is back, and the person is still signed in: the question goes out again.
  server.refuse = false;
  server.state = OFFICE;
  await vi.waitFor(() => expect(got).toBe(200), { timeout: 15_000, interval: 200 });
  expect(teamNow()).toMatchObject({ over: null, away: null });
}, 30_000);

it('puts the cursor back where it was after a sign-in over the page', async () => {
  await draw(<Gate><input aria-label="What is written" /></Gate>);
  const written = box('What is written');
  written.focus();
  server.state = { ...OFFICE, step: 'sign-in' };
  await tell('changed');
  expect(teamNow().over).toBe('sign-in');
  expect(document.activeElement).toBe(box('Sign-in name'));
  server.state = OFFICE;
  await act(() => signedIn());
  await wait();
  expect(document.activeElement).toBe(written);
});

it('shows an admin the people after a restore before anything else, and switches off whoever is ticked', async () => {
  const { user } = server.session!;
  const person = (id: string, firstName: string, state: string) => ({ id, firstName, lastName: 'Rowan', loginName: firstName.toLowerCase(), role: 'rep', state });
  server.restored = { backupMadeAt: '2026-12-01T08:00:00.000Z', restoredAt: '2026-12-02T08:00:00.000Z', people: [person(user.id, 'Ann', 'active'), person('2', 'Sam', 'active'), person('3', 'Eva', 'invited')] };
  server.state = { ...OFFICE, afterRestore: true };
  await open();
  await act(() => signedIn());
  await wait();
  expect(text()).toContain('A backup was restored');
  expect(text()).toContain('Besides you, these 2 people can sign in again.');
  expect(text()).not.toContain('The work of the day');
  // Nobody can switch themself off.
  expect([...document.querySelectorAll('input[type=checkbox]')]).toHaveLength(2);
  expect(buttons('Let Everybody In')).toHaveLength(1);
  await press(box('Switch off Sam Rowan (sam), Rep'));
  await press(buttons('Switch Off 1 and Let the Others In')[0]);
  await wait();
  expect(server.off).toEqual({ off: ['2'] });
  expect(text()).toContain('The work of the day');
});

it('asks an admin whose last code is some minutes old for the password and a code before anybody is let in', async () => {
  const { user } = server.session!;
  const person = (id: string, firstName: string) => ({ id, firstName, lastName: 'Rowan', loginName: firstName.toLowerCase(), role: 'rep', state: 'active' });
  server.restored = { backupMadeAt: '2026-12-01T08:00:00.000Z', restoredAt: '2026-12-02T08:00:00.000Z', people: [person(user.id, 'Ann'), person('2', 'Sam')] };
  server.state = { ...OFFICE, afterRestore: true };
  server.off = null;
  server.proof = ['password', 'code'];
  await open();
  await act(() => signedIn());
  await wait();
  await press(buttons('Let Everybody In')[0]);
  await wait();
  expect(text()).toContain('Is it you?');
  // Whoever stops here has let nobody in, and reads no word of a fault.
  await press(buttons('Cancel')[0]);
  await wait();
  expect(text()).not.toContain('Is it you?');
  expect(text()).toContain('A backup was restored');
  expect(text()).not.toContain('That could not be saved.');
  expect(server.off).toBeNull();
  expect(buttons('Let Everybody In')[0]!.disabled).toBe(false);
  await press(buttons('Let Everybody In')[0]);
  await wait();
  await type(box('Your password'), 'violet tractor river lamp');
  await type(box('The code from your phone'), '123 456');
  await press(buttons('Go On')[0]);
  await wait();
  expect(server.off).toEqual({ off: [], password: 'violet tractor river lamp', code: '123456' });
  expect(text()).toContain('The work of the day');
  server.proof = [];
});

it('names the new team on the page after the claim', async () => {
  await draw(<Steps start="claim" mode="server" team={null} onIn={() => undefined} />);
  for (const [label, value] of [['Claim code', 'QUAY-7731'], ['Name of the team', 'Harbor Supplies'], ['Your name', 'Ann Lee'], ['Your sign-in name', 'ann'], ['Password', 'violet tractor river lamp'], ['The same password again', 'violet tractor river lamp']] as const) await type(box(label), value);
  await press(buttons('Go On')[0]);
  expect(text()).toContain('Set up your second step');
  expect(text()).toContain('Harbor Supplies');
});

it('after "Sign out" in another tab nothing of the person stays here, unless they were writing something', async () => {
  window.history.pushState(null, '', '/sales/o/Lead/list');
  await open(true);
  server.state = { ...OFFICE, step: 'sign-in' };
  await tell('signed-out');
  expect([loads, teamNow().over]).toEqual([0, 'sign-in']);
  server.state = OFFICE;
  await act(() => signedIn());
  expect(teamNow().over).toBeNull();

  await open();
  server.state = { ...OFFICE, step: 'sign-in' };
  await tell('signed-out');
  expect([loads, teamNow().over]).toEqual([1, null]);
  // The same for a page that "Back" brings out of the browser's memory.
  await act(async () => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })); });
  await wait();
  expect(loads).toBe(2);
});

it('starts anew for an admin who signs in over a page after a restore', async () => {
  await open();
  server.state = { ...OFFICE, step: 'sign-in' };
  await tell('changed');
  expect(teamNow().over).toBe('sign-in');
  const before = loads;
  server.state = { ...OFFICE, afterRestore: true };
  await act(() => signedIn());
  expect(loads).toBe(before + 1);
  server.state = OFFICE;
  await act(() => signedIn());
});
