// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SessionView } from '../../../packages/platform/src/api.js';
import type { FieldError } from '../../../packages/platform/src/contracts.js';
import { PROGRAM_RIGHTS, RECORD_RIGHTS, type OfficeView, type PersonRow, type RolesView, type RoleView } from '../../../packages/platform/src/team-api.js';
import { allowedOf } from '../../src/lib/rights';
import { CrmError } from '../../src/sales/api/client';
import { AiPage } from '../../src/settings/AiPage';
import { Me } from '../../src/settings/Me';
import type { SettingsPageProps } from '../../src/settings/Settings';
import { MyKeys } from '../../src/settings/team/AiKeys';
import { Idle, Office } from '../../src/settings/team/Office';
import { changedOf, People, roleQuestion } from '../../src/settings/team/People';
import { Roles } from '../../src/settings/team/Roles';
import { Sharing } from '../../src/settings/team/Sharing';
import { TurnOn } from '../../src/settings/team/TurnOn';
import type { PersonValues } from '../../src/team/api';
import { askState, signedIn, startAnew } from '../../src/team/store';
import { box, buttons, dialogs, draw, press, SESSION, type, wait } from '../dom';

vi.mock('../../src/team/store', async (original) => ({ ...await original<typeof import('../../src/team/store')>(), startAnew: vi.fn(), signedIn: vi.fn() }));

// The pages of the settings in a team, drawn without a browser and with made-up answers.
const [ANN, BEN, KURT] = ['005000000000001AAA', '005000000000002AAA', '005000000000003AAA'];
const right = (on: boolean): RoleView['others'] => Object.fromEntries(RECORD_RIGHTS.map((r) => [r, on])) as unknown as RoleView['others'];
const program = (on: boolean): RoleView['program'] => Object.fromEntries(PROGRAM_RIGHTS.map((r) => [r, on])) as unknown as RoleView['program'];
const ROLES: RoleView[] = [
  { id: 'admin', label: 'Admin', description: '', admin: true, objects: {}, others: right(true), program: program(true) },
  { id: 'manager', label: 'Manager', description: '', admin: false, objects: {}, others: right(true), program: { ...program(false), transfer: true } },
  { id: 'rep', label: 'Rep', description: '', admin: false, objects: {}, others: right(true), program: program(false) },
];
const VIEW: RolesView = { roles: ROLES, objects: [{ name: 'Lead', label: 'Leads', icon: 'standard:lead', sharing: 'private', follows: [] }] };
const person = (id: string, firstName: string, more: Partial<PersonRow> = {}): PersonRow => ({
  id, firstName, lastName: 'Sample', loginName: `${firstName.toLowerCase()}@example.com`, email: `${firstName.toLowerCase()}@example.com`, title: '', phone: '', role: 'rep', managerId: null, apps: null, state: 'active',
  hasAuthenticator: true, lastSeenAt: '2026-12-01T10:00:00Z', invitedUntil: null, records: 0, ...more,
});
const PEOPLE = [person(ANN, 'Ann', { role: 'admin' }), person(BEN, 'Ben', { records: 3 }), person(KURT, 'Kurt', { state: 'off', records: 4 })];
const refuse = (status: number, message: string, errors: readonly FieldError[] = []): never => { throw new CrmError(status, message, errors); };
const needs = (field: string): never => refuse(400, `Type your ${field}.`, [{ field, code: 'NEEDED', message: `Type your ${field}.` }]);

type Stub = Readonly<Record<string, unknown>>;
function props({ team = {}, api = {}, permissions = ['users.manage'], builder = true, settings = {} }: { readonly team?: Stub; readonly api?: Stub; readonly permissions?: readonly string[]; readonly builder?: boolean; readonly settings?: SessionView['settings'] }): SettingsPageProps {
  const values = { FirstName: 'Ann', LastName: 'Sample', Title: 'Director', Email: 'ann@example.com', Phone: null };
  const session = { ...SESSION, user: { ...SESSION.user, id: ANN, name: 'Ann Sample', permissions, values }, can: { sales: true, builder, importExport: true }, settings } as unknown as SessionView;
  return { team: { people: async () => PEOPLE, roles: async () => VIEW, closedTo: async () => ({ records: 0, said: null, privateOnes: 0, saidOfPrivate: null }), ...team }, api, session, allowed: allowedOf(session, 'office'), onChanged: async () => undefined } as unknown as SettingsPageProps;
}
const page = (node: ReactNode): Promise<void> => draw(node);
const text = (): string => document.body.textContent ?? '';
const entries = (): string[] => [...document.querySelectorAll('[role=menuitem]')].map((e) => e.textContent ?? '');
const menuOf = (name: string): Promise<void> => press(document.querySelector(`button[aria-label$="actions for ${name}"], button[title$="actions for ${name}"]`) ?? undefined);
const pick = (name: string): Promise<void> => press([...document.querySelectorAll('[role=menuitem]')].find((e) => e.textContent === name));
async function choose(label: string, option: string): Promise<void> {
  await press(box(label));
  await press([...document.querySelectorAll('[role=option]')].find((o) => o.textContent?.startsWith(option)));
}
const show = async (): Promise<void> => choose('Show', 'Everybody');
async function send(form: string): Promise<void> {
  await act(async () => { document.querySelector<HTMLFormElement>(`#${form}`)!.requestSubmit(); });
  await wait();
}

beforeAll(async () => {
  globalThis.fetch = async (input) => (String(input) === '/api/team/state' ? new Response(JSON.stringify({ mode: 'office', step: 'in', team: 'Harbor Supplies' })) : new Response('{}', { status: 404 }));
  await (await import('../../src/team/store')).askState();
});

describe('one\'s own details in a team', () => {
  it('are shown without a button that the server would refuse, with the place where they are changed', async () => {
    await page(<Me {...props({})} />);
    expect(text()).toContain('Ann Sample');
    expect(text()).toContain('ann@example.com');
    expect([buttons('Save').length, document.querySelectorAll('input').length]).toEqual([0, 0]);
    expect(document.querySelector('a[href="/settings/people"]')?.textContent).toBe('People');
    await page(<Me {...props({ permissions: ['Lead.see'] })} />);
    expect(text()).toContain('An admin changes them in Settings, under People.');
  });
});

describe('the menu of a person', () => {
  it('has on one\'s own line nothing that would lock oneself out', async () => {
    await page(<People {...props({})} />);
    await menuOf('Ann Sample');
    expect(entries()).toEqual(['Edit', 'Change My Password', 'Set Up a New Phone', 'Where I Am Signed In']);
    await pick('Change My Password');
    expect(dialogs()).toEqual([]);
    await menuOf('Ben Sample');
    expect(entries()).toEqual(['Edit', 'Reset Password', 'Reset Second Step', 'Where They Are Signed In', 'Deactivate']);
  });
  it('gives the records of somebody who is off already to somebody else', async () => {
    const off = vi.fn(async (id: string, _to: string | null) => ({ ...PEOPLE.find((p) => p.id === id)!, records: 0 }));
    await page(<People {...props({ team: { off } })} />);
    await show();
    await menuOf('Kurt Sample');
    expect(entries()).toEqual(['Edit', 'Switch On Again', 'Give Their Records to…']);
    await pick('Give Their Records to…');
    expect(text()).toContain('Kurt Sample is switched off and still owns 4 records.');
    await press(buttons('Give Them Away')[0]);
    expect(text()).toContain('Choose a person.');
    expect(off).not.toHaveBeenCalled();
    await choose('Give their records to', 'Ben Sample');
    await press(buttons('Give Them Away')[0]);
    expect(off.mock.calls).toEqual([[KURT, BEN]]);
    expect(text()).toContain('Ben Sample has the records of Kurt Sample now.');
  });
  it('says what comes next when somebody who never joined is switched on', async () => {
    await page(<People {...props({ team: { people: async () => [...PEOPLE.slice(0, 2), person(KURT, 'Kurt', { state: 'off', hasAuthenticator: false, lastSeenAt: null })] } })} />);
    await show();
    await menuOf('Kurt Sample');
    // They own nothing, so there is nothing to give away.
    expect(entries()).toEqual(['Edit', 'Switch On Again']);
    await pick('Switch On Again');
    expect(text()).toContain('Kurt Sample had not joined yet. Send them a new invitation afterwards.');
    expect(text()).not.toContain('password from before');
  });
});

describe('changing a person', () => {
  const change = vi.fn(async (id: string, values: Partial<PersonValues>) => ({ ...PEOPLE.find((p) => p.id === id)!, ...values }));
  const edit = async (name: string, more: Stub = {}): Promise<void> => {
    change.mockClear();
    await page(<People {...props({ team: { change, ...more } })} />);
    await press(buttons(name)[0]);
  };
  it('sends only what is different, so that two admins don\'t write over each other', async () => {
    await edit('Ben Sample');
    await type(box('Title'), 'Inside Sales');
    await send('person');
    expect(change.mock.calls.map(([id, values]) => [id, values])).toEqual([[BEN, { title: 'Inside Sales' }]]);
    await edit('Ben Sample');
    await send('person');
    expect(change).not.toHaveBeenCalled();
    expect(dialogs()).toEqual([]);
  });
  it('asks before a role is changed, with stronger words for an admin', async () => {
    await edit('Ben Sample');
    await choose('Role', 'Manager');
    await send('person');
    expect(dialogs()).toContain('Change the role');
    expect(change).not.toHaveBeenCalled();
    await press(buttons('Change the Role')[0]);
    expect(change.mock.calls[0]!.slice(0, 2)).toEqual([BEN, { role: 'manager' }]);

    await edit('Ben Sample');
    await choose('Role', 'Admin');
    await send('person');
    expect(dialogs()).toContain('Make Ben Sample an admin');
    expect(text()).toContain('An admin sees and changes every record of everybody.');
    await press(buttons('Cancel').at(-1));
    expect(change).not.toHaveBeenCalled();
  });
  it('warns whoever takes the role Admin from themself', async () => {
    await edit('Ann Sample');
    await choose('Role', 'Rep');
    await send('person');
    expect(dialogs()).toContain('Give up being an admin');
    expect(text()).toContain("You can't take this back yourself.");
    expect(change).not.toHaveBeenCalled();
  });
  it('starts the program anew for whoever has given it up, because their pages of the team are closed', async () => {
    const change = vi.fn(async (_id: string, changes: object) => ({ ...PEOPLE[0]!, ...changes }));
    const people = vi.fn(async () => PEOPLE);
    await page(<People {...props({ team: { change, people } })} />);
    await press(buttons('Ann Sample')[0]);
    await choose('Role', 'Rep');
    await send('person');
    await press(buttons('Give It Up')[0]);
    expect(change).toHaveBeenCalledWith(ANN, { role: 'rep' }, {});
    expect(startAnew).toHaveBeenCalledWith('/settings');
    expect(people).toHaveBeenCalledTimes(1);
  });
  it('knows when no question is needed', () => {
    const [admin, manager, rep] = ROLES;
    expect(roleQuestion('Ben', false, rep, rep)).toBeNull();
    expect(roleQuestion('Ben', false, undefined, rep)).toBeNull();
    expect(roleQuestion('Ben', false, undefined, admin)?.strong).toBe(true);
    expect(roleQuestion('Ben', false, admin, manager)).toMatchObject({ strong: false, text: expect.stringContaining('no longer manage the team') });
    const values: PersonValues = { firstName: 'Ben', lastName: 'Sample', loginName: 'ben', email: '', title: '', phone: '', role: 'rep', managerId: null, apps: ['Sales'] };
    expect(changedOf(values, { ...values, apps: ['Sales'] })).toEqual({});
    expect(changedOf(values, { ...values, apps: null, managerId: ANN })).toEqual({ apps: null, managerId: ANN });
  });
  it('says when the ticks and the role together open nothing', async () => {
    await page(<People {...props({ team: { people: async () => [PEOPLE[0]!, person(BEN, 'Ben', { apps: ['App_Builder'] })] } })} />);
    await press(buttons('Ben Sample')[0]);
    expect(text()).toContain("With these ticks this person can't open anything");
  });
});

describe('what asks for the password again', () => {
  const key = { id: 'k1', label: 'Laptop', person: { id: ANN, name: 'Ann Sample' }, madeAt: '2026-12-01T10:00:00Z', lastUsedAt: null, lastClient: null };
  it('sends the same once more with what the server wanted, and a wrong password once', async () => {
    const asked: unknown[] = [];
    const newAiKey = async (_label: string, proof: { readonly password?: string; readonly code?: string } = {}) => {
      asked.push(proof);
      if (!proof.password) return needs('password');
      if (!proof.code) return needs('code');
      return proof.password === 'right' ? { key: 'ssk_example', row: key } : refuse(400, "The password isn't right.");
    };
    await page(<MyKeys {...props({ team: { aiKeys: async () => [], newAiKey } })} onKey={() => undefined} />);
    await press(buttons('Make a Key')[0]);
    await type(box('Name of the key'), 'Laptop');
    await send('new-key');
    expect(dialogs()).toEqual(['Make a key', 'Is it you?']);
    await type(box('Your password'), 'wrong');
    await send('prove');
    // One more thing is wanted, which is no fault.
    expect(document.querySelector('#prove [role=alert], #prove .slds-theme_error')).toBeNull();
    await type(box('The code from your phone'), '123 456');
    await send('prove');
    expect(text()).toContain("The password isn't right.");
    expect(dialogs()).toEqual(['Make a key', 'Is it you?']);
    await type(box('Your password'), 'right');
    await type(box('The code from your phone'), '654321');
    await send('prove');
    expect(asked).toEqual([{}, { password: 'wrong' }, { password: 'wrong', code: '123456' }, { password: 'right', code: '654321' }]);
    expect(dialogs()).toEqual(['Your new key']);
  });
  it('does nothing and says nothing when the person thinks better of it', async () => {
    await page(<People {...props({ team: { reset: async () => needs('password') } })} />);
    await menuOf('Ben Sample');
    await pick('Reset Password');
    await press(buttons('Reset')[0]);
    expect(dialogs()).toEqual(['Reset the password', 'Is it you?']);
    await press(buttons('Cancel').at(-1));
    expect(dialogs()).toEqual(['Reset the password']);
    expect(document.querySelector('[role=dialog] [role=alert], [role=dialog] .slds-theme_error')).toBeNull();
    expect(buttons('Reset')[0]!.disabled).toBe(false);
  });
  it('gives another refusal back to the page that asked', async () => {
    const reset = async (_id: string, _what: string, proof?: { readonly password?: string }) => (proof?.password ? refuse(409, 'This person is switched off.') : needs('password'));
    await page(<People {...props({ team: { reset } })} />);
    await menuOf('Ben Sample');
    await pick('Reset Password');
    await press(buttons('Reset')[0]);
    await type(box('Your password'), 'right');
    await send('prove');
    expect(dialogs()).toEqual(['Reset the password']);
    expect(text()).toContain('This person is switched off.');
  });
});

describe('turning team mode on', () => {
  let office = globalThis.fetch;
  beforeAll(() => { office = globalThis.fetch; });
  afterAll(async () => { globalThis.fetch = office; await askState(); });
  const SAM = { id: BEN, name: 'Sam Rowan', loginName: 'sam', role: 'Rep', admin: false, state: 'active' };
  const EVA = { id: KURT, name: 'Eva Lind', loginName: 'eva', role: 'Admin', admin: true, state: 'invited' };
  const fill = async (): Promise<void> => {
    for (const [label, value] of [['Name of the team', 'Harbor Supplies'], ['Password', 'violet tractor river lamp'], ['The same password again', 'violet tractor river lamp']] as const) await type(box(label), value);
    await press(box('FRONT-DESK shall hold the data for the team, and I sign in from now on'));
  };
  const open = async (team: Stub): Promise<void> => {
    const all = props({ team });
    await page(<TurnOn team={all.team} name="Ann Sample" email="ann@example.com" view={{ computerName: 'FRONT-DESK', firewallHint: null } as OfficeView} onClose={() => undefined} />);
  };
  const steps = {
    turnOn: vi.fn(async (_: unknown) => ({ address: 'otpauth://totp/Example?secret=JBSWY3DPEHPK3PXP', secret: 'JBSWY3DPEHPK3PXP', start: 'this-window' })),
    confirmOn: vi.fn(async (_: string, _start: string) => ({ codes: ['AAAA-1111', 'BBBB-2222'] })),
  };

  it('asks which people of the team before may come back, and nobody is ticked', async () => {
    await open({ ...steps, earlier: async () => [SAM, EVA] });
    expect(text()).toContain('Who of your team before may sign in again?');
    expect(text()).toContain('An admin sees and changes everything.');
    expect(text()).toContain('Had not joined yet, and needs a new invitation.');
    await fill();
    await send('team-on');
    expect(steps.turnOn).toHaveBeenLastCalledWith({ team: 'Harbor Supplies', name: 'Ann Sample', loginName: 'ann@example.com', password: 'violet tractor river lamp', again: [] });
    // One step back: what was typed is still there.
    await press(buttons('Back')[0]);
    await press(box('Sam Rowan (sam), Rep'));
    await send('team-on');
    expect(steps.turnOn).toHaveBeenLastCalledWith(expect.objectContaining({ team: 'Harbor Supplies', again: [BEN] }));
  });
  it('is on with the last button only, and says so when it took too long', async () => {
    const finishOn = vi.fn(async (_start: string): Promise<unknown> => refuse(400, 'Turning team mode on was not started, or it took too long. Start it again.'));
    globalThis.fetch = async () => new Response(JSON.stringify({ mode: 'solo', step: 'in', team: null }));
    await open({ ...steps, finishOn, earlier: async () => [] });
    expect(text()).not.toContain('Who of your team before');
    const toCodes = async (): Promise<void> => {
      await send('team-on');
      await type(box('The six figures that the app shows now'), '123 456');
      await press(buttons('Go On')[0]);
      // Both later steps say which start they belong to, so that a second window can't finish this one.
      expect(steps.confirmOn).toHaveBeenLastCalledWith('123456', 'this-window');
      expect(text()).toContain("Team mode isn't on yet.");
      expect(text()).toContain('BBBB-2222');
      await press(box('I have saved them'));
    };
    await fill();
    await toCodes();
    expect(finishOn).not.toHaveBeenCalled();
    await press(buttons('Turn On Team Mode')[0]);
    expect(finishOn).toHaveBeenLastCalledWith('this-window');
    expect(text()).toContain("Start it again. You get new recovery codes then. The ones you saved just now don't count.");
    expect((box('Name of the team') as HTMLInputElement).value).toBe('Harbor Supplies');
    expect(signedIn).not.toHaveBeenCalled();
    finishOn.mockResolvedValue({ step: 'in' });
    await toCodes();
    await press(buttons('Turn On Team Mode')[0]);
    expect(signedIn).toHaveBeenCalledTimes(1);
  });
});

describe('the page of the office', () => {
  const OFFICE: OfficeView = { mode: 'office', canTurnOn: true, computerName: 'FRONT-DESK', reachable: true, problem: null, keepAwake: false, backup: { folder: 'E:\\Backups', hour: 18, keep: 14, last: null }, computers: [], atMainComputer: true };
  const WIFI = { card: 'Wi-Fi', range: '192.168.1.0/24', address: '192.168.1.20' }, CABLE = { card: 'Ethernet 2', range: '10.0.5.0/24', address: '10.0.5.7' };
  const office = (view: Partial<OfficeView>, team: Stub = {}): Promise<void> => page(<Office {...props({ team: { office: async () => ({ ...OFFICE, ...view }), ...team } })} />);

  it('asks about each network by itself, names it in the question, and sends one yes for one network', async () => {
    const officeNetwork = vi.fn(async () => ({ ...OFFICE, otherNetwork: true, otherNetworks: [CABLE] }));
    await office({ reachable: false, waits: 'network', otherNetwork: true, otherNetworks: [WIFI, CABLE] }, { officeNetwork });
    expect([buttons('This Is Our Office Network').length, buttons('This Is Our Office Network: Wi-Fi').length, buttons('This Is Our Office Network: Ethernet 2').length]).toEqual([0, 1, 1]);
    expect(text()).toContain('address 192.168.1.20');
    await press(buttons('This Is Our Office Network: Wi-Fi')[0]);
    expect(dialogs()).toEqual(['This is our office network']);
    expect(text()).toContain('This is about one network: the one of "Wi-Fi", in which FRONT-DESK has the address 192.168.1.20.');
    expect(text()).not.toContain('the one of "Ethernet 2"');
    await press(buttons('Cancel')[0]);
    expect(officeNetwork).not.toHaveBeenCalled();
    await press(buttons('This Is Our Office Network: Wi-Fi')[0]);
    await press(buttons('Yes, Our Network')[0]);
    // The yes carries the card and the address that the question showed, not only the range.
    expect(officeNetwork.mock.calls).toEqual([[WIFI]]);
    // The one that is left is named beside its button, and waits for a yes of its own.
    expect(buttons('This Is Our Office Network')).toHaveLength(1);
    expect(text()).toContain('Ethernet 2, address 10.0.5.7');
    expect(text()).toContain('This computer is also in a network that nobody has called your office network.');
    await press(buttons('This Is Our Office Network')[0]);
    expect(text()).toContain('the one of "Ethernet 2", in which FRONT-DESK has the address 10.0.5.7');
    await press(buttons('Yes, Our Network')[0]);
    expect(officeNetwork.mock.calls).toEqual([[WIFI], [CABLE]]);
  });

  it('keeps two networks with the same range of addresses apart: two rows, two questions, and each yes for its own card', async () => {
    const GUESTS = { card: 'Wi-Fi', range: '192.168.1.0/24', address: '192.168.1.21' }, WIRE = { card: 'Ethernet', range: '192.168.1.0/24', address: '192.168.1.20' };
    const officeNetwork = vi.fn(async () => ({ ...OFFICE, otherNetwork: true, otherNetworks: [GUESTS] }));
    const complaints = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await office({ reachable: false, waits: 'network', otherNetwork: true, otherNetworks: [WIRE, GUESTS] }, { officeNetwork });
    expect([buttons('This Is Our Office Network: Ethernet').length, buttons('This Is Our Office Network: Wi-Fi').length]).toEqual([1, 1]);
    expect(text()).toContain('address 192.168.1.20');
    expect(text()).toContain('address 192.168.1.21');
    await press(buttons('This Is Our Office Network: Ethernet')[0]);
    expect(text()).toContain('the one of "Ethernet", in which FRONT-DESK has the address 192.168.1.20');
    await press(buttons('Yes, Our Network')[0]);
    expect(officeNetwork.mock.calls).toEqual([[WIRE]]);
    // Two rows of one list are told apart by more than their range.
    expect(complaints.mock.calls.map((call) => String(call[0])).filter((line) => line.includes('same key'))).toEqual([]);
    complaints.mockRestore();
  });

  it('asks a main computer that names no network about the one it is in', async () => {
    const officeNetwork = vi.fn(async () => OFFICE);
    const { atMainComputer: _, ...older } = OFFICE;
    await page(<Office {...props({ team: { office: async () => ({ ...older, reachable: false, waits: 'network', otherNetwork: true }), officeNetwork } })} />);
    await press(buttons('This Is Our Office Network')[0]);
    expect(text()).toContain('Every computer in the network that FRONT-DESK is in now can then reach the door of Sales Suite.');
    await press(buttons('Yes, Our Network')[0]);
    expect(officeNetwork.mock.calls).toEqual([[undefined]]);
    expect(buttons('This Is Our Office Network')).toHaveLength(0);
  });

  it('names in a question about the computer the networks that the answer takes as the office, and sends exactly those', async () => {
    const mainComputerHere = vi.fn(async () => OFFICE);
    const moved = { reachable: false, waits: 'main-computer', problem: 'The data of this team came to this computer in a backup, or from another computer.', otherNetwork: true } as const;
    // One network: the question says which one, and that the answer makes it the office.
    await office({ ...moved, otherNetworks: [WIFI] }, { mainComputerHere });
    // While the computer itself is asked about, no network has a button of its own.
    expect(buttons('This Is Our Office Network')).toHaveLength(0);
    await press(buttons('This Is the Main Computer Now')[0]);
    expect(text()).toContain('Your yes also makes the network that FRONT-DESK is in at this moment a network of your office: the one of "Wi-Fi" (address 192.168.1.20). Every computer in it can then reach the door of Sales Suite.');
    expect(text()).toContain('In a hotel, a café or a Wi-Fi for guests, press Cancel.');
    await press(buttons('Yes, This Computer')[0]);
    expect(mainComputerHere.mock.calls).toEqual([[false, [WIFI]]]);
    // Two networks: both are named, and both are sent.
    await office({ ...moved, waits: 'same-computer', otherNetworks: [WIFI, CABLE] }, { mainComputerHere });
    await press(buttons('This Is Still the Main Computer')[0]);
    expect(text()).toContain('Your yes also makes the networks that FRONT-DESK is in at this moment networks of your office: those of "Wi-Fi" (address 192.168.1.20) and "Ethernet 2" (address 10.0.5.7).');
    await press(buttons('Yes, the Same Computer')[0]);
    expect(mainComputerHere.mock.calls.at(-1)).toEqual([true, [WIFI, CABLE]]);
    // None is known: the question says that the answer takes none, and none is sent.
    await office({ ...moved, otherNetwork: false, otherNetworks: [] }, { mainComputerHere });
    await press(buttons('This Is the Main Computer Now')[0]);
    expect(text()).toContain('This answer makes no network a network of your office.');
    expect(text()).not.toContain('Your yes also makes');
    await press(buttons('Yes, This Computer')[0]);
    expect(mainComputerHere.mock.calls.at(-1)).toEqual([false, []]);
    // The computer gets into another network while the question is open: the yes is for the network that the question named.
    let now = [WIFI];
    const asked = vi.fn(async () => ({ ...OFFICE, ...moved, otherNetworks: now }));
    await page(<Office {...props({ team: { office: asked, mainComputerHere } })} />);
    await press(buttons('This Is the Main Computer Now')[0]);
    now = [CABLE];
    const looks = asked.mock.calls.length;
    await press(buttons('Look Again')[0]);
    expect(asked.mock.calls.length).toBe(looks + 1);
    expect(text()).toContain('the one of "Wi-Fi" (address 192.168.1.20)');
    expect(text()).not.toContain('"Ethernet 2" (address 10.0.5.7)');
    await press(buttons('Yes, This Computer')[0]);
    expect(mainComputerHere.mock.calls.at(-1)).toEqual([false, [WIFI]]);
  });

  it('asks a computer that lost its note whether it is still the main computer, and keeps the two answers apart', async () => {
    const mainComputerHere = vi.fn(async () => OFFICE);
    const lost = { reachable: false, waits: 'same-computer', problem: 'What this computer remembered about its office was lost.' } as const;
    await office(lost, { mainComputerHere });
    expect([buttons('This Is the Main Computer Now').length, buttons('This Is Our Office Network').length]).toEqual([0, 0]);
    await press(buttons('This Is Still the Main Computer')[0]);
    expect(dialogs()).toEqual(['This is still the main computer']);
    expect(text()).toContain("Sales Suite can't tell by itself whether FRONT-DESK is still the computer that has been the main computer of your team.");
    expect(text()).toContain('Then nothing changes for the others, and they work on as before.');
    await press(buttons('Yes, the Same Computer')[0]);
    expect(mainComputerHere.mock.calls).toEqual([[true, []]]);
    expect(buttons('This Is Still the Main Computer')).toHaveLength(0);
    // The other answer is the question of a new main computer, with all that follows from it.
    await office(lost, { mainComputerHere });
    await press(buttons('The Data Came From Another Computer')[0]);
    expect(dialogs()).toEqual(['This is the main computer now']);
    expect(text()).toContain('The old main computer must stay off for good.');
    expect(text()).toContain('choose "New Invitation"');
    await press(buttons('Yes, This Computer')[0]);
    expect(mainComputerHere.mock.calls).toEqual([[true, []], [false, []]]);
  });

  it('says at another computer in one sentence what is done at the main computer itself, in place of a button', async () => {
    const saveBackup = vi.fn(), officeNetwork = vi.fn(), newConnection = vi.fn();
    await office({ atMainComputer: false, otherNetwork: true, otherNetworks: [WIFI] }, { saveBackup, officeNetwork, newConnection });
    expect(text()).toContain('FRONT-DESK is also in a network that nobody has called your office network. The door stays shut there.');
    expect(text()).toContain('An admin can call it your office network only at the main computer of the team itself, FRONT-DESK.');
    expect(text()).toContain('The backups go to E:\\Backups on FRONT-DESK. Where and when they are made is set at the main computer of the team itself, FRONT-DESK.');
    expect(text()).toContain('A new connection is made at the main computer of the team itself, FRONT-DESK.');
    expect([...document.querySelectorAll('button')].map((b) => b.textContent).filter((name) => /Office Network|New Connection|^Save$|Choose a Folder|Main Computer/.test(name ?? ''))).toEqual([]);
    expect(document.querySelectorAll('input[type=text]:not([role=combobox]):not([disabled])')).toHaveLength(0);
    expect([box('Every day at').disabled, box('Keep the backups of').disabled, box('Sign out after').disabled]).toEqual([true, true, false]);
    expect(buttons('Back Up Now')[0]!.disabled).toBe(false);
    // At the main computer itself all of it is there.
    await office({ otherNetwork: true, otherNetworks: [WIFI] });
    expect([buttons('This Is Our Office Network').length, buttons('Make a New Connection').length, buttons('Save').length]).toEqual([1, 1, 1]);
    expect(box('Folder on FRONT-DESK').value).toBe('E:\\Backups');
    expect(text()).not.toContain('at the main computer of the team itself');
  });

  it('says after a lost backup that passwords and second steps are reset too, and who needs a new invitation', async () => {
    await office({});
    expect(text()).toContain('Their passwords stay as they are. Whoever was invited and has not joined yet needs a new invitation: under "People", open the menu beside their name and choose "New Invitation".');
    expect(text()).toContain('After a lost or stolen backup also reset the password and the second step of everybody, under "People"');
  });
});

describe('the other pages of a team', () => {
  it('ask before an object is opened, say what is opened with it, and ask before it is closed', async () => {
    const share = vi.fn(async () => VIEW);
    await page(<Sharing {...props({ team: { share } })} />);
    await choose('Who sees records of Leads', 'Everybody can read and change');
    expect(text()).toContain('The notes, tasks, events and files on them are seen too.');
    await page(<Sharing {...props({ team: { share, roles: async () => ({ ...VIEW, objects: [{ ...VIEW.objects[0]!, sharing: 'edit' }] }) } })} />);
    await choose('Who sees records of Leads', 'Only the owner and those above');
    expect(dialogs()).toEqual(['Close Leads again']);
    expect(share).not.toHaveBeenCalled();
    await press(buttons('Close')[0]);
    expect(share).toHaveBeenCalledWith('Lead', 'private', {});
    // Everybody goes on reading them, so nothing is closed.
    await page(<Sharing {...props({ team: { share, roles: async () => ({ ...VIEW, objects: [{ ...VIEW.objects[0]!, sharing: 'edit' }] }) } })} />);
    await choose('Who sees records of Leads', 'Everybody can read');
    expect(dialogs()).toEqual(['Let everybody only read Leads']);
    await press(buttons('Change')[0]);
    expect(share).toHaveBeenLastCalledWith('Lead', 'read', {});
  });
  it('ask for the password and the code before the sharing or a role is changed, when the server wants them', async () => {
    type Typed = { readonly password?: string; readonly code?: string };
    const both = (proof: Typed): void => {
      const missing = (['password', 'code'] as const).filter((field) => !proof[field]);
      if (missing.length > 0) refuse(400, 'Type your password and a code from your authenticator app to do this.', missing.map((field) => ({ field, code: 'NEEDED', message: 'Type it.' })));
    };
    const share = vi.fn(async (_object: string, _to: string, proof: Typed = {}) => { both(proof); return VIEW; });
    await page(<Sharing {...props({ team: { share } })} />);
    await choose('Who sees records of Leads', 'Everybody can read and change');
    await press(buttons('Open')[0]);
    // Above the question that was asked before. Both boxes at once: the server names everything that is missing in one answer.
    expect(dialogs()).toEqual(['Open Leads to everybody', 'Is it you?']);
    await type(box('Your password'), 'violet tractor river lamp');
    await type(box('The code from your phone'), '123 456');
    await send('prove');
    expect(share.mock.calls).toEqual([['Lead', 'edit', {}], ['Lead', 'edit', { password: 'violet tractor river lamp', code: '123456' }]]);
    expect(dialogs()).toEqual([]);

    const saveRole = vi.fn(async (_id: string, _rights: unknown, proof: Typed = {}) => { both(proof); return ROLES[1]!; });
    await page(<Roles {...props({ team: { saveRole } })} />);
    await press(box('Leads: Delete'));
    await press(buttons('Save')[0]);
    expect(dialogs()).toEqual(['Is it you?']);
    // Whoever thinks better of it has changed nothing, and the ticks stay as they were set.
    await press(buttons('Cancel').at(-1));
    expect(dialogs()).toEqual([]);
    expect(saveRole).toHaveBeenCalledTimes(1);
    expect(buttons('Save')[0]!.disabled).toBe(false);
    await press(buttons('Save')[0]);
    await type(box('Your password'), 'violet tractor river lamp');
    await type(box('The code from your phone'), '654321');
    await send('prove');
    expect(saveRole.mock.calls.at(-1)![2]).toEqual({ password: 'violet tractor river lamp', code: '654321' });
    expect(dialogs()).toEqual([]);
  });
  it('say in words what each right means, and what the App Builder reaches', async () => {
    await page(<Roles {...props({})} />);
    for (const words of ['Take records out as a file.', 'What they build can reach every record']) expect(text()).toContain(words);
  });
  it('let an admin choose when somebody is signed out', async () => {
    const keep = vi.fn(async () => ({ ok: true }));
    await page(<Idle {...props({ api: { keep }, settings: { 'sign-out-after-minutes': 45 } })} />);
    expect(box('Sign out after').value).toBe('45 minutes');
    await choose('Sign out after', '2 hours');
    expect(keep).toHaveBeenCalledWith('sign-out-after-minutes', 120);
  });
  it('show one\'s keys while the connection is off, and offer building only to who may build', async () => {
    const key = { id: 'k1', label: 'Laptop', person: { id: ANN, name: 'Ann Sample' }, madeAt: '2026-12-01T10:00:00Z', lastUsedAt: null, lastClient: null };
    const team = { aiKeys: async () => [key] };
    const api = { ai: async () => ({ mode: 'off', command: null, lastUsed: null }) };
    await page(<AiPage {...props({ team, api, permissions: ['Lead.see'], builder: false })} />);
    await wait(50);
    expect(buttons('Cancel the key Laptop')).toHaveLength(1);
    expect(text()).not.toContain('Build only');
    expect(text()).toContain('Choose "Records" to connect your AI.');
    expect(text()).not.toContain('holds your key');
    await page(<AiPage {...props({ team, api })} />);
    await wait(50);
    expect(text()).toContain('Build only');
  });
  it('say that the copied lines hold the key, what the AI reads, and where the values from before are', async () => {
    const api = { ai: async () => ({ mode: 'records', command: null, lastUsed: null }) };
    await page(<AiPage {...props({ team: { aiKeys: async () => [] }, api })} />);
    await wait(50);
    expect(text()).toContain('What you copy below holds your key. Whoever reads it can do what your AI may do.');
    expect(text()).toContain('It reads what you see yourself, also a field that is stored encrypted when you see it whole.');
    expect(text()).toContain('What it writes over in a record stays in the history of that record.');
  });
});
