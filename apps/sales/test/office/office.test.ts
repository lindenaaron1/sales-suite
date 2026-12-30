import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { open as openFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type ClosableDatabase } from '@sales-suite/platform/db';
import type { NetworkTable, OwnAddress } from '../../src/server/office/addresses.js';
import { cameThroughOffice, type DoorOptions } from '../../src/server/office/door.js';
import { hashOfId, type MachineMark } from '../../src/server/office/machine.js';
import type { Routers } from '../../src/server/office/network.js';
import { adminIsReady, AT_THE_MAIN_COMPUTER, FROM_BACKUP, FROM_BACKUP_ASK, NO_ADMIN_YET, NO_OFFICE_ADDRESS, NOT_CONNECTED, NOTE_HELD, Office, OTHER_NETWORK, ROUTER_NOT_SEEN, SAME_COMPUTER_ASK, SAME_COMPUTER_UNSURE, STILL_STARTING, teamState, type Door, type OfficeOptions } from '../../src/server/office/office.js';
import { fromText } from '../../src/server/office/text.js';
import { firewallHint, WINDOWS_WORDS, type WindowsAnswer, type WindowsQuestion } from '../../src/server/office/windows.js';
import { turnTeamOn } from './world.js';

const card = (address: string, bits: number, mac = '3c:22:fb:00:00:01') => ({ address, family: 'IPv4', cidr: `${address}/${bits}`, mac, internal: false, netmask: '' });
const OFFICE_NET = { 'Wi-Fi': [card('192.168.1.20', 24)], Ethernet: [card('10.4.7.9', 16)], lo: [{ ...card('127.0.0.1', 8, '00:00:00:00:00:00'), internal: true }] } as unknown as NetworkTable;
const BACKUP = { folder: null, hour: 2, keep: 14, last: null };
const TEAM = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const firewallOn = { 1: { on: true, blockAll: false }, 2: { on: true, blockAll: false }, 4: { on: true, blockAll: false } };
const ROUTERS = [{ alias: 'Wi-Fi', mac: 'a4:91:b1:00:00:01' }, { alias: 'Ethernet', mac: 'a4:91:b1:00:00:02' }];
const allPrivate: WindowsAnswer = { networks: [{ alias: 'Wi-Fi', category: 1 }, { alias: 'Ethernet', category: 1 }], gateways: ROUTERS, rules: [{ allow: 1, protocol: 6, profiles: 2 }], profiles: firewallOn };
const HINT = firewallHint('win32');
/** The machine the tests call "this computer", and another one. */
const THIS_MACHINE: MachineMark = { hardware: hashOfId('hardware', 'front-desk'), system: hashOfId('system', 'front-desk') };
const OTHER_MACHINE: MachineMark = { hardware: hashOfId('hardware', 'new-computer'), system: hashOfId('system', 'new-computer') };
/** The two networks of the office, as a question of the page names them. */
const CABLE = { card: 'Ethernet', range: '10.4.0.0/16', address: '10.4.7.9' }, WIFI = { card: 'Wi-Fi', range: '192.168.1.0/24', address: '192.168.1.20' };
const BOTH = [CABLE, WIFI];

/** A door that only writes down what it was asked to do: no test of this file listens anywhere. */
class MadeUpDoor implements Door {
  port: number | null = null;
  addresses: readonly OwnAddress[] = [];
  static made: MadeUpDoor[] = [];
  static taken = false;
  closes = 0;
  constructor(readonly options: DoorOptions) { MadeUpDoor.made.push(this); }
  async open(addresses: readonly OwnAddress[], wanted = 4621): Promise<number | null> {
    if (addresses.length === 0 || MadeUpDoor.taken) return null;
    this.addresses = addresses;
    this.port = wanted;
    return wanted;
  }
  async close(): Promise<void> { this.closes += 1; this.port = null; this.addresses = []; }
}
const lastDoor = (): MadeUpDoor => MadeUpDoor.made.at(-1)!;
const open = (): string[] => (lastDoor()?.port ? lastDoor().addresses.map((one) => one.address) : []);

type Hook = (request: unknown, reply?: unknown, payload?: unknown) => Promise<unknown>;

describe('the office of a main computer', () => {
  let db: ClosableDatabase;
  let folder: string;
  const said: string[] = [];
  const clock = { now: new Date('2026-12-21T17:00:00Z') };
  let network: NetworkTable = OFFICE_NET;
  let windows: WindowsAnswer | null = allPrivate;
  let asked: WindowsQuestion[] = [];
  let machine: MachineMark = THIS_MACHINE;
  const hooksOf = new WeakMap<Office, Record<string, Hook[]>>();
  const office = (more: Partial<OfficeOptions> = {}, joined = true): Office => {
    const hooks: Record<string, Hook[]> = {};
    const made = new Office({
      db, dataFolder: folder, canTurnOn: true, backup: async () => BACKUP, log: (message) => said.push(message), now: () => clock.now, computerName: 'FRONT-DESK', platform: 'win32', patience: 1,
      interfaces: () => network, windows: async (question) => { asked.push(question); return windows; }, machine: async () => machine, ready: async () => true, door: (options) => new MadeUpDoor(options), ...more,
    });
    if (joined) made.attach({ routing: () => undefined, addHook: (name: string, hook: Hook) => { (hooks[name] ??= []).push(hook); } } as never);
    hooksOf.set(made, hooks);
    return made;
  };
  /** A request as the program sees it, from this computer itself or through the door for the others. */
  const request = (route: string, { through = false, method = 'GET', headers = {}, address = '192.168.1.77' }: { through?: boolean; method?: string; headers?: Record<string, string>; address?: string } = {}) => {
    const socket = { remoteAddress: address };
    if (through) cameThroughOffice(socket as never);
    return { raw: { socket }, routeOptions: { url: route }, headers, method };
  };
  /** Somebody who is signed in works through the door, at a computer with this name. */
  const works = async (one: Office, address: string, name: string, status = 200, route = '/api/crm/records/:object'): Promise<void> => {
    await hooksOf.get(one)!['onResponse']![0]!(request(route, { through: true, address, headers: { 'x-computer': name } }), { statusCode: status });
  };
  /** What the page of the team shows when the look that it began has come to its end. */
  const seen = async (one: Office) => { await one.view(); await one.settled(); return one.view(); };
  const later = (ms: number): void => { vi.setSystemTime(Date.now() + ms); };
  /** What a computer has written down about its office. */
  const noteOf = (where = folder) => JSON.parse(readFileSync(join(where, 'office-here.json'), 'utf8')) as { cert?: string; machine?: MachineMark; networks?: { net: string; gateway: string | null }[]; keepAwake?: boolean; port?: number };
  /** The certificate that the text for joining carries. */
  const certOf = async (one: Office): Promise<string> => { const read = fromText(await one.joinText(null)); return 'connection' in read ? read.connection.cert : ''; };
  /** The program runs for one person. Then an admin turns the team on at this computer and sets up their sign-in. */
  const turnedOn = async (one: Office): Promise<void> => {
    await turnTeamOn(db, TEAM, 'solo');
    await one.start();
    await turnTeamOn(db, TEAM);
    await one.opened();
  };

  beforeAll(async () => { db = await createTestDatabase(); });
  afterAll(async () => { await db.close(); });
  beforeEach(async () => {
    folder = mkdtempSync(join(tmpdir(), 'office-test-'));
    MadeUpDoor.made = [];
    MadeUpDoor.taken = false;
    said.length = 0;
    asked = [];
    network = OFFICE_NET;
    windows = allPrivate;
    machine = THIS_MACHINE;
    await db.query('DROP TABLE IF EXISTS team_settings');
    await turnTeamOn(db, TEAM);
    return () => rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  });
  afterEach(() => { vi.useRealTimers(); });

  it('reads the mode from the database, and takes a database from before teams as one person', async () => {
    expect(await teamState(db)).toEqual({ mode: 'office', team: 'Example Team', teamId: TEAM });
    await db.query('DROP TABLE team_state');
    expect(await teamState(db)).toEqual({ mode: 'solo', team: null, teamId: null });
    expect(await adminIsReady(db)).toBe(false);
    const alone = office();
    await alone.start();
    expect(MadeUpDoor.made).toHaveLength(0);
    // Before the team is turned on, the page can already say what the firewall of the computer will ask.
    expect(await alone.view()).toEqual({ mode: 'solo', canTurnOn: true, computerName: 'FRONT-DESK', reachable: false, problem: null, keepAwake: false, backup: BACKUP, computers: [], waits: null, otherNetwork: false, otherNetworks: [], looking: false, firewallHint: HINT });
    expect(HINT).toContain('If the question shows boxes, tick "Private networks" only, then press Allow.');
    expect(firewallHint('darwin')).toContain('"node"');
    expect(firewallHint('linux')).toBeNull();
    expect(alone.forDesktop()).toEqual({ on: false, keepAwake: false, others: 0 });
    await alone.stop();
  });

  it('opens no door for one person, whoever asks', async () => {
    await turnTeamOn(db, TEAM, 'solo');
    const alone = office();
    await alone.start();
    await alone.opened();
    expect(open()).toEqual([]);
    await expect(alone.joinText(null)).rejects.toThrow('This text is only for a team in an office');
    await alone.stop();
  });

  it('takes an admin for ready only with a password and an authenticator, and says no when it can not find out', async () => {
    // The columns of the part that keeps people, as far as this question reads them.
    await db.query('CREATE TABLE team_people (user_id text PRIMARY KEY, role_id text NOT NULL, state text NOT NULL, password_hash text, otp_secret text)');
    try {
      expect(await adminIsReady(db)).toBe(false);
      await db.query("INSERT INTO team_people VALUES ('u1', 'admin', 'active', 'hash', NULL), ('u2', 'admin', 'invited', 'hash', 'secret'), ('u3', 'rep', 'active', 'hash', 'secret'), ('u4', 'admin', 'off', 'hash', 'secret'), ('u5', 'admin', 'active', NULL, 'secret')");
      expect(await adminIsReady(db)).toBe(false);
      await db.query("UPDATE team_people SET otp_secret = 'secret' WHERE user_id = 'u1'");
      expect(await adminIsReady(db)).toBe(true);
      // A table of another shape: not known, so no.
      await db.query('ALTER TABLE team_people DROP COLUMN otp_secret');
      expect(await adminIsReady(db)).toBe(false);
    } finally {
      await db.query('DROP TABLE team_people');
    }
  });

  it('opens the door only when an admin can sign in with both steps, and again by itself at the next start', async () => {
    // A team begins: the program runs for one person, and the door opens the moment the first admin has confirmed the authenticator app.
    const first = office();
    await turnTeamOn(db, TEAM, 'solo');
    await first.start();
    expect(MadeUpDoor.made).toHaveLength(0);
    await turnTeamOn(db, TEAM);
    await first.opened();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(first.forDesktop().on).toBe(true);
    const cert = await certOf(first);
    await first.stop();
    // A start at which no admin can sign in with both steps, as after the second step of the only admin was reset.
    const made = MadeUpDoor.made.length;
    const early = office({ ready: async () => false });
    await early.start();
    expect(MadeUpDoor.made).toHaveLength(made);
    expect(said.join()).toContain('no admin has finished setting up the sign-in');
    expect(await early.view()).toMatchObject({ mode: 'office', reachable: false, problem: NO_ADMIN_YET, waits: null });
    expect(NO_ADMIN_YET).toBe('No admin has finished setting up the sign-in yet. Until then no other computer can reach this one.');
    expect(early.forDesktop().on).toBe(false);
    // No text for joining goes out meanwhile: whose data this is, is judged when the door opens.
    await expect(early.joinText(null)).rejects.toMatchObject({ status: 409, message: NO_ADMIN_YET });
    // The moment an admin has confirmed the authenticator app, the part that keeps people says so.
    await early.opened();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(early.forDesktop().on).toBe(true);
    expect(await certOf(early)).toBe(cert);
    await early.stop();
    const next = office();
    await next.start();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(await certOf(next)).toBe(cert);
    await next.stop();
  });

  it('leaves an open door as it is when another admin sets up their sign-in', async () => {
    const one = office();
    await one.opened();
    const door = lastDoor();
    const closes = door.closes;
    // Each admin who confirms an authenticator makes the sign-in part call this. Requests that are under way go through this very door.
    await one.opened();
    await one.opened();
    expect(lastDoor()).toBe(door);
    expect(door.closes).toBe(closes);
    expect(MadeUpDoor.made).toHaveLength(1);
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    await one.stop();
  });

  it('opens no door in a program that is not installed, whatever the data says', async () => {
    const copy = office({ canTurnOn: false });
    await copy.start();
    await copy.opened();
    expect(MadeUpDoor.made).toHaveLength(0);
    expect(said.join('\n')).toContain('this is not an installed Sales Suite, so no door is opened');
    expect(await copy.view()).toMatchObject({ mode: 'office', canTurnOn: false, reachable: false, problem: expect.stringContaining('this is not an installed Sales Suite') });
    await expect(copy.joinText(null)).rejects.toThrow('this is not an installed Sales Suite');
    await copy.stop();
  });

  it('keeps the door shut in a network that Windows calls public, and says what to do', async () => {
    windows = { ...allPrivate, networks: [{ alias: 'Wi-Fi', category: 0 }, { alias: 'Ethernet', category: 0 }] };
    const cafe = office();
    await cafe.opened();
    expect(open()).toEqual([]);
    expect(await seen(cafe)).toMatchObject({ reachable: false, problem: WINDOWS_WORDS.public, waits: null });
    // The admin tells Windows that one of them is the office: a door on that one only, and it is the office from now on.
    windows = { ...allPrivate, networks: [{ alias: 'Wi-Fi', category: 1 }, { alias: 'Ethernet', category: 0 }] };
    await cafe.opened();
    expect(open()).toEqual(['192.168.1.20']);
    expect(await seen(cafe)).toMatchObject({ reachable: true, problem: null, waits: null });
    expect(JSON.parse(readFileSync(join(folder, 'office-here.json'), 'utf8'))).toMatchObject({ networks: [{ net: '192.168.1.0/24', gateway: 'a4:91:b1:00:00:01' }] });
    await cafe.stop();
  });

  it('shuts the door within a minute when a network turns public, and asks the firewall only now and then', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const one = office();
    await turnedOn(one);
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(asked.map((question) => question.firewall)).toEqual([true]);
    // Nothing changed, and the last answer is fresh: nobody is asked.
    later(10_000);
    await one.watch();
    later(10_000);
    await one.watch();
    expect(asked).toHaveLength(1);
    // The person switches the network to public in the settings of Windows. No address changes.
    windows = { ...allPrivate, networks: [{ alias: 'Wi-Fi', category: 0 }, { alias: 'Ethernet', category: 0 }] };
    for (let i = 0; i < 4; i++) { later(10_000); await one.watch(); }
    expect(open()).toEqual([]);
    // The networks were asked, the slow firewall was not.
    expect(asked.map((question) => question.firewall)).toEqual([true, false]);
    expect(await seen(one)).toMatchObject({ reachable: false, problem: WINDOWS_WORDS.public });
    // Only a person changes that. Until then Windows is asked every five minutes, not every half minute: each question takes seconds of the processor.
    const shut = asked.length;
    for (let i = 0; i < 29; i++) { later(10_000); await one.watch(); }
    expect(asked).toHaveLength(shut);
    later(10_000);
    await one.watch();
    expect(asked).toHaveLength(shut + 1);
    expect(open()).toEqual([]);
    // The person has put it right and looks at the page, or presses Look Again: asked at once, and the door opens.
    windows = allPrivate;
    later(10_000);
    await seen(one);
    expect(asked).toHaveLength(shut + 2);
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    // The firewall again after ten minutes.
    const before = asked.length;
    for (let i = 0; i < 62; i++) { later(10_000); await one.watch(); }
    expect(asked.slice(before).filter((question) => question.firewall)).toHaveLength(1);
    expect(asked.slice(before).length).toBeGreaterThanOrEqual(9);
    await one.stop();
  });

  it('keeps the door shut until Windows has answered', async () => {
    windows = null;
    const silent = office();
    await silent.opened();
    expect(open()).toEqual([]);
    expect(await seen(silent)).toMatchObject({ reachable: false, problem: WINDOWS_WORDS['no-answer'] });
    const broken = office({ windows: async () => { throw new Error('no PowerShell'); } });
    await broken.opened();
    expect(open()).toEqual([]);
    await silent.stop();
    await broken.stop();
  });

  it('leaves an open door alone when Windows misses one answer, shuts it at the second, and asks again every half minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const one = office();
    await turnedOn(one);
    const door = lastDoor();
    // A busy computer: one question gets no answer. The addresses are the same.
    windows = null;
    for (let i = 0; i < 6; i++) { later(10_000); await one.watch(); }
    expect(asked).toHaveLength(2);
    expect(lastDoor()).toBe(door);
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    // Asked again after half a minute, not after ten. The answer is there again: nothing happened to anybody.
    windows = allPrivate;
    for (let i = 0; i < 3; i++) { later(10_000); await one.watch(); }
    expect(asked).toHaveLength(3);
    expect(lastDoor()).toBe(door);
    expect(door.port).toBe(4621);
    // Two in a row: now nobody knows what network this is.
    windows = null;
    for (let i = 0; i < 12; i++) { later(10_000); await one.watch(); }
    expect(open()).toEqual([]);
    expect(await seen(one)).toMatchObject({ reachable: false, problem: WINDOWS_WORDS['no-answer'] });
    // And it opens by itself half a minute after Windows answers again.
    windows = allPrivate;
    for (let i = 0; i < 3; i++) { later(10_000); await one.watch(); }
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    await one.stop();
  });

  it('says in one sentence what the firewall of Windows does, and nothing when it could not be asked', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const one = office();
    for (const [rules, profiles, problem] of [
      [[], firewallOn, WINDOWS_WORDS['not-asked']],
      [[{ allow: 0, protocol: 6, profiles: 7 }, { allow: 1, protocol: 6, profiles: 2 }], firewallOn, WINDOWS_WORDS.blocks],
      [[{ allow: 1, protocol: 6, profiles: 2 }], { ...firewallOn, 2: { on: true, blockAll: true } }, WINDOWS_WORDS['lets-nobody-in']],
    ] as const) {
      windows = { ...allPrivate, rules, profiles };
      await one.closed();
      await one.opened();
      expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
      expect(await seen(one)).toMatchObject({ reachable: false, problem, firewallHint: HINT });
    }
    // A firewall that a firm's rules have switched off can't be asked: the door is open all the same, and nothing is said about it.
    windows = { ...allPrivate, rules: [], profiles: {}, firewallRead: false };
    await one.closed();
    await one.opened();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(await seen(one)).toMatchObject({ reachable: true, problem: null });
    // Whatever the rules say: a computer that came through is the proof.
    windows = { ...allPrivate, rules: [] };
    later(601_000);
    await one.closed();
    await one.opened();
    expect(await seen(one)).toMatchObject({ reachable: false, problem: WINDOWS_WORDS['not-asked'] });
    lastDoor().options.seen?.('192.168.1.77', 'RECEPTION');
    expect(await seen(one)).toMatchObject({ reachable: true, problem: null, firewallHint: null });
    await one.stop();
    for (const sentence of Object.values(WINDOWS_WORDS)) expect(sentence).toMatch(/^[A-Z].*\.$/);
    expect(WINDOWS_WORDS['not-asked']).toContain('tick "Private networks" only, then press Allow');
  });

  it('says what is the matter when no door can be opened: no network, no address of an office, a network without a name yet, no free port', async () => {
    network = { lo: OFFICE_NET['lo'] } as NetworkTable;
    const alone = office();
    await alone.opened();
    expect(await seen(alone)).toMatchObject({ reachable: false, problem: NOT_CONNECTED });
    const mac = office({ windows: null, platform: 'darwin', routers: async () => new Map() });
    await mac.opened();
    expect(await seen(mac)).toMatchObject({ reachable: false, problem: NOT_CONNECTED });
    // Connected, but only with an address from the internet, or with the newer kind of address.
    network = { lo: OFFICE_NET['lo'], Ethernet: [card('203.0.113.9', 24)], 'Wi-Fi': [{ ...card('2001:db8::5', 64), family: 'IPv6', cidr: '2001:db8::5/64' }] } as unknown as NetworkTable;
    await mac.closed();
    await mac.opened();
    expect(await seen(mac)).toMatchObject({ reachable: false, problem: NO_OFFICE_ADDRESS });
    // Connected, and Windows has not found out yet which network it is.
    network = OFFICE_NET;
    windows = { ...allPrivate, networks: [] };
    await alone.closed();
    await alone.opened();
    expect(await seen(alone)).toMatchObject({ reachable: false, problem: WINDOWS_WORDS.unnamed });
    // In the office, and other programs hold every port the door could take.
    windows = allPrivate;
    MadeUpDoor.taken = true;
    const elsewhere = mkdtempSync(join(tmpdir(), 'office-full-'));
    const full = office({ dataFolder: elsewhere });
    await full.opened();
    expect((await seen(full)).problem).toMatch(/^Sales Suite could not open its door for the other computers: other programs use the ports 4621 to 4631\./);
    await alone.stop();
    await mac.stop();
    await full.stop();
    rmSync(elsewhere, { recursive: true, force: true, maxRetries: 5 });
  });

  it('follows the computer to a new address in the office, and closes when the team is gone', async () => {
    const one = office({ windows: null, platform: 'darwin', routers: async () => new Map([['Wi-Fi', 'a4:91:b1:00:00:01'], ['Ethernet', 'a4:91:b1:00:00:02']]) });
    await turnedOn(one);
    const first = lastDoor();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    await one.watch();
    expect(lastDoor()).toBe(first);
    network = { ...OFFICE_NET, 'Wi-Fi': [card('192.168.1.77', 24)] } as unknown as NetworkTable;
    await one.watch();
    expect(first.closes).toBeGreaterThan(0);
    expect(open()).toEqual(['10.4.7.9', '192.168.1.77']);
    expect(fromText(await one.joinText(null))).toMatchObject({ connection: { at: ['10.4.7.9', '192.168.1.77'] } });
    // Somebody turned the team off in the database without telling the office: it notices at its next look.
    await turnTeamOn(db, TEAM, 'solo');
    await one.watch();
    expect(open()).toEqual([]);
    expect(one.forDesktop().on).toBe(false);
    await one.stop();
  });

  it('shuts the door on a new address before Windows is asked about it, and at once after the computer slept', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    let answer: (given: WindowsAnswer | null) => void = () => undefined;
    let slow = false;
    const one = office({ windows: (question) => { asked.push(question); return slow ? new Promise((done) => { answer = done; }) : Promise.resolve(windows); } });
    await turnedOn(one);
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    // A new address: another network, for all that is known. Windows takes its time to answer.
    slow = true;
    network = { ...OFFICE_NET, 'Wi-Fi': [card('192.168.1.77', 24)] } as unknown as NetworkTable;
    later(10_000);
    const looking = one.watch();
    await vi.waitFor(() => { expect(asked).toHaveLength(2); });
    expect(open()).toEqual([]);
    answer(allPrivate);
    await looking;
    expect(open()).toEqual(['10.4.7.9', '192.168.1.77']);
    // The lid was shut for an hour. The computer wakes with the same addresses, perhaps somewhere else: shut first, asked then.
    later(3600_000);
    const waking = one.watch();
    await vi.waitFor(() => { expect(asked).toHaveLength(3); });
    expect(open()).toEqual([]);
    answer({ ...allPrivate, networks: [{ alias: 'Wi-Fi', category: 0 }, { alias: 'Ethernet', category: 0 }] });
    await waking;
    expect(open()).toEqual([]);
    expect(await one.view()).toMatchObject({ reachable: false, problem: WINDOWS_WORDS.public });
    slow = false;
    await one.stop();
  });

  it('closes at once, also while Windows is still being asked, gives the question up, and stays shut', async () => {
    let answer: (given: WindowsAnswer) => void = () => undefined;
    let given: WindowsQuestion | null = null;
    const slow = office({ windows: (question) => { given = question; return new Promise<WindowsAnswer>((done) => { answer = done; }); } });
    const opening = slow.opened();
    await vi.waitFor(() => { expect(given).not.toBeNull(); });
    // Turning the team off and ending the program wait for nothing: Windows may take half a minute.
    await slow.closed();
    await slow.stop();
    expect(given!.signal?.aborted).toBe(true);
    expect(open()).toEqual([]);
    answer(allPrivate);
    await opening;
    expect(open()).toEqual([]);
    expect(await slow.view()).toMatchObject({ reachable: false, problem: expect.stringMatching(/^The door for other computers was shut when team mode was being turned off\./) });
  });

  it('answers the page of the team at once, and looks at the network meanwhile', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    let answer: (given: WindowsAnswer | null) => void = () => undefined;
    let slow = false;
    const one = office({ windows: (question) => { asked.push(question); return slow ? new Promise((done) => { answer = done; }) : Promise.resolve(windows); } });
    await one.opened();
    expect(await one.view()).toMatchObject({ reachable: true, looking: false });
    expect(asked).toHaveLength(1);
    // "Look Again" some seconds later. Windows needs four seconds; the page has its answer before.
    slow = true;
    later(6000);
    expect(await one.view()).toMatchObject({ reachable: true, problem: null, looking: true });
    expect(await one.view()).toMatchObject({ looking: true });
    await vi.waitFor(() => { expect(asked).toHaveLength(2); });
    answer({ ...allPrivate, networks: [{ alias: 'Wi-Fi', category: 0 }, { alias: 'Ethernet', category: 0 }] });
    await one.settled();
    expect(await one.view()).toMatchObject({ reachable: false, problem: WINDOWS_WORDS.public, looking: false });
    expect(asked).toHaveLength(2);
    slow = false;
    await one.stop();
  });

  it('writes the text for joining with the id, the certificate, the addresses, the name and the port, and the token only when given', async () => {
    const one = office();
    await one.opened();
    const read = fromText(await one.joinText('q7Zr0mW3kXv9LtB2nHc5YdPa8sEuJf1GiKoNxMwTzVb'));
    expect(read).toMatchObject({ connection: { v: 1, id: TEAM, at: ['10.4.7.9', '192.168.1.20'], name: 'FRONT-DESK', port: 4621, once: 'q7Zr0mW3kXv9LtB2nHc5YdPa8sEuJf1GiKoNxMwTzVb' } });
    const again = fromText(await one.joinText(null));
    expect('connection' in again && 'once' in again.connection).toBe(false);
    expect('connection' in read && 'connection' in again && read.connection.cert === again.connection.cert).toBe(true);
    // While the door is shut the text names the addresses it had last.
    await one.closed();
    expect(fromText(await one.joinText(null))).toMatchObject({ connection: { at: ['10.4.7.9', '192.168.1.20'], port: 4621 } });
    await one.stop();
    // Nothing of it is in what the program wrote to its log.
    expect(said.join('\n')).not.toContain(TEAM);
    expect(said.join('\n')).not.toMatch(/PRIVATE|SalesSuiteTeam/);
  });

  it('makes a new connection: a new certificate and a new id of the team, so that nobody who joined before gets in', async () => {
    const one = office();
    await one.opened();
    await works(one, '192.168.1.77', 'RECEPTION');
    const before = fromText(await one.joinText(null));
    const old = lastDoor();
    const key = readFileSync(join(folder, 'office', 'office.pem'), 'utf8');
    const NEW_TEAM = 'ffeeddccbbaa99887766554433221100';
    await one.newConnection(NEW_TEAM);
    // The old door is shut, with everybody who was connected. The new one knows the new id and the new key only.
    expect(old.port).toBeNull();
    expect(lastDoor()).not.toBe(old);
    expect(lastDoor().options.teamId).toBe(NEW_TEAM);
    expect(lastDoor().options.pem).not.toBe(key);
    expect(lastDoor().options.pem).toBe(readFileSync(join(folder, 'office', 'office.pem'), 'utf8'));
    expect(await teamState(db)).toMatchObject({ mode: 'office', teamId: NEW_TEAM });
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    const after = fromText(await one.joinText(null));
    expect('connection' in before && 'connection' in after && after.connection.cert !== before.connection.cert && after.connection.id === NEW_TEAM).toBe(true);
    // The list of computers begins anew: each of them has to join again.
    expect(await one.view()).toMatchObject({ reachable: true, waits: null, computers: [] });
    await one.stop();
    // The next start finds its own certificate and needs no question.
    const next = office();
    await next.start();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(lastDoor().options.teamId).toBe(NEW_TEAM);
    expect(await next.view()).toMatchObject({ waits: null });
    await next.stop();
    expect(said.join('\n')).not.toContain(NEW_TEAM);
    // For one person there is no connection to make.
    await turnTeamOn(db, TEAM, 'solo');
    await expect(office().newConnection(NEW_TEAM)).rejects.toThrow('A new connection is made for a team in an office');
  });

  it('keeps the door shut for data that came in a backup, until an admin says here that this is the main computer now', async () => {
    const certOf = async (one: Office): Promise<string> => { const read = fromText(await one.joinText(null)); return 'connection' in read ? read.connection.cert : ''; };
    const first = office();
    await first.opened();
    const cert = await certOf(first);
    const key = readFileSync(join(folder, 'office', 'office.pem'), 'utf8');
    expect((await first.view()).problem).toBeNull();
    await first.stop();
    // The same computer after its own backup was put back: the folder of the certificate is another one with the same file in it.
    cpSync(join(folder, 'office'), join(folder, 'office-restored'), { recursive: true });
    rmSync(join(folder, 'office'), { recursive: true });
    renameSync(join(folder, 'office-restored'), join(folder, 'office'));
    const again = office();
    await again.start();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(await certOf(again)).toBe(cert);
    expect(await again.view()).toMatchObject({ problem: null, waits: null });
    expect(await again.confirmHere()).toBe(false);
    await again.stop();
    expect(said.join('\n')).not.toContain('did not begin on this computer');

    // Another computer gets the data in a backup, with the certificate of the first in it. Its door stays shut, and it never uses that certificate.
    const made = MadeUpDoor.made.length;
    const other = mkdtempSync(join(tmpdir(), 'office-moved-'));
    cpSync(join(folder, 'office'), join(other, 'office'), { recursive: true });
    const moved = office({ dataFolder: other });
    await moved.start();
    expect(MadeUpDoor.made).toHaveLength(made);
    expect(said.join('\n')).toContain('The data of this team did not begin on this computer.');
    // The question names the networks this computer is in: the answer takes them as the office.
    expect(await seen(moved)).toMatchObject({ mode: 'office', reachable: false, problem: FROM_BACKUP_ASK, waits: 'main-computer', computers: [], otherNetworks: BOTH });
    expect(FROM_BACKUP_ASK).toContain('only when the old main computer stays off for good');
    await expect(moved.joinText(null)).rejects.toThrow(FROM_BACKUP_ASK);
    // Nothing opens it but the admin's word: not time, not a look at the network, not another admin who sets up their sign-in.
    await moved.watch();
    await moved.opened();
    await moved.settled();
    expect(MadeUpDoor.made).toHaveLength(made);
    expect(readFileSync(join(other, 'office', 'office.pem'), 'utf8')).toBe(key);
    expect(moved.forDesktop().others).toBe(0);

    // The admin says so, at this computer.
    expect(await moved.confirmHere(BOTH)).toBe(true);
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    const own = await certOf(moved);
    expect(own).not.toBe(cert);
    expect(own.length).toBeGreaterThan(300);
    // The key of the first computer is gone from this one, and the door was made with the new one.
    const pem = readFileSync(join(other, 'office', 'office.pem'), 'utf8');
    expect(pem).not.toBe(key);
    expect(lastDoor().options.pem).toBe(pem);
    // The admin reads what to do next, until somebody of the team works through the door of this computer.
    expect(await moved.view()).toMatchObject({ reachable: true, problem: FROM_BACKUP, waits: null, computers: [] });
    lastDoor().options.seen?.('192.168.1.31', 'RECEPTION');
    expect(await moved.view()).toMatchObject({ reachable: true, problem: null, computers: [] });
    await works(moved, '192.168.1.31', 'RECEPTION');
    expect(await moved.view()).toMatchObject({ reachable: true, problem: null, computers: [{ name: 'RECEPTION' }] });
    await moved.stop();
    // From then on the certificate is this computer's own, and the network it was confirmed in is its office.
    const next = office({ dataFolder: other });
    await next.start();
    expect(await certOf(next)).toBe(own);
    expect(await next.view()).toMatchObject({ problem: null, waits: null });
    await next.stop();

    // Data that came without any certificate, on a computer that never opened a door for this team: the same question.
    const third = mkdtempSync(join(tmpdir(), 'office-moved-'));
    const bare = office({ dataFolder: third });
    await bare.start();
    expect(await bare.view()).toMatchObject({ reachable: false, problem: FROM_BACKUP_ASK, waits: 'main-computer' });
    expect(existsSync(join(third, 'office', 'office.pem'))).toBe(false);
    // Asking for the text for joining makes no certificate there either: with one, this computer would count as the main computer from then on.
    await expect(bare.joinText(null)).rejects.toMatchObject({ status: 409, message: FROM_BACKUP_ASK });
    await expect(bare.joinText('token-of-an-invitation')).rejects.toMatchObject({ status: 409, message: FROM_BACKUP_ASK });
    expect(existsSync(join(third, 'office', 'office.pem'))).toBe(false);
    expect(existsSync(join(third, 'office-here.json'))).toBe(false);
    await bare.stop();
    const bareAgain = office({ dataFolder: third });
    await bareAgain.start();
    expect(await bareAgain.view()).toMatchObject({ reachable: false, problem: FROM_BACKUP_ASK, waits: 'main-computer' });
    await bareAgain.stop();
    // The same in the first moment of the program, while it still reads what is there: nothing is made and nothing goes out.
    const soon = mkdtempSync(join(tmpdir(), 'office-moved-'));
    let go!: (ready: boolean) => void;
    const early = office({ dataFolder: soon, ready: () => new Promise<boolean>((done) => { go = done; }) });
    const starting = early.start();
    await expect(early.joinText(null)).rejects.toMatchObject({ status: 503, message: STILL_STARTING });
    await expect(early.joinText('token-of-an-invitation')).rejects.toMatchObject({ status: 503, message: STILL_STARTING });
    expect(existsSync(join(soon, 'office', 'office.pem'))).toBe(false);
    go(true);
    await starting;
    expect(await early.view()).toMatchObject({ reachable: false, problem: FROM_BACKUP_ASK, waits: 'main-computer' });
    await expect(early.joinText(null)).rejects.toMatchObject({ status: 409, message: FROM_BACKUP_ASK });
    expect(existsSync(join(soon, 'office', 'office.pem'))).toBe(false);
    await early.stop();
    // And a certificate of another computer is refused also when it turns up while the program runs.
    const fourth = mkdtempSync(join(tmpdir(), 'office-moved-'));
    const running = office({ dataFolder: fourth });
    await running.opened();
    await running.closed();
    cpSync(join(folder, 'office'), join(fourth, 'office'), { recursive: true });
    await running.opened();
    expect(open()).toEqual([]);
    expect(await running.view()).toMatchObject({ waits: 'main-computer' });
    expect(readFileSync(join(fourth, 'office', 'office.pem'), 'utf8')).toBe(key);
    await running.stop();
    for (const folderMade of [other, third, fourth]) rmSync(folderMade, { recursive: true, force: true, maxRetries: 5 });
  });

  it('opens no door with a certificate whose mark it could not write down, and leaves a certificate it can not read as it is', async () => {
    // The note of this computer can't be written: a folder is in the place where it is written first.
    mkdirSync(join(folder, 'office-here.json.part'));
    const one = office();
    await one.opened();
    expect(open()).toEqual([]);
    expect(MadeUpDoor.made).toHaveLength(0);
    expect((await seen(one)).problem).toMatch(/^The certificate of this computer could not be made, read or written down\./);
    expect(said.join('\n')).toContain('could not be written down');
    // No certificate stays behind that nobody has written down: it would look like one from a backup at the next start.
    expect(existsSync(join(folder, 'office', 'office.pem'))).toBe(false);
    await expect(one.joinText(null)).rejects.toThrow('The certificate of this computer could not be made, read or written down.');
    // The disk is fine again: "Look Again" opens the door.
    rmSync(join(folder, 'office-here.json.part'), { recursive: true });
    expect(existsSync(join(folder, 'office-here.json'))).toBe(false);
    await one.closed();
    await one.opened();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    const key = readFileSync(join(folder, 'office', 'office.pem'), 'utf8');
    await one.stop();

    // The file of the certificate is there but can't be read at this moment: another program holds it, or its rights are wrong.
    renameSync(join(folder, 'office', 'office.pem'), join(folder, 'office', 'kept.pem'));
    mkdirSync(join(folder, 'office', 'office.pem'));
    said.length = 0;
    const next = office();
    await next.start();
    expect(open()).toEqual([]);
    expect((await seen(next)).problem).toMatch(/^The certificate of this computer could not be made, read or written down\./);
    expect(said.join('\n')).toMatch(/The certificate could not be read \((EISDIR|EPERM|EACCES)\)\. The door stays shut, and the file is left as it is\./);
    // Nothing was put in its place, and nothing new was made.
    expect(readFileSync(join(folder, 'office', 'kept.pem'), 'utf8')).toBe(key);
    expect(existsSync(join(folder, 'office', 'office.pem.unreadable'))).toBe(false);
    // Readable again: the same certificate as before, and everybody who joined still gets in.
    rmSync(join(folder, 'office', 'office.pem'), { recursive: true });
    renameSync(join(folder, 'office', 'kept.pem'), join(folder, 'office', 'office.pem'));
    await next.closed();
    await next.opened();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(lastDoor().options.pem).toBe(key);
    await next.stop();
    if (process.platform !== 'win32') chmodSync(folder, 0o700);
  });

  it('opens the door only in the network of the office, and elsewhere when an admin has said so at this computer', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // A Mac: nothing like the kinds of network of Windows is there to ask. The router tells one network from another.
    let routers: Routers = new Map([['en0', 'a4:91:b1:00:00:01']]);
    network = { en0: [card('192.168.1.20', 24)] } as unknown as NetworkTable;
    const mac = office({ windows: null, platform: 'darwin', routers: async () => routers });
    await turnedOn(mac);
    expect(open()).toEqual(['192.168.1.20']);
    expect(said).toContain('This network is remembered as the network of the office. In another one the door stays shut until an admin opens it there.');
    expect(JSON.parse(readFileSync(join(folder, 'office-here.json'), 'utf8')).networks).toEqual([{ net: '192.168.1.0/24', gateway: 'a4:91:b1:00:00:01' }]);

    // In a café, with another range of addresses: no door, and the page says why.
    network = { en0: [card('10.20.30.40', 24)] } as unknown as NetworkTable;
    routers = new Map([['en0', '00:1c:42:aa:bb:cc']]);
    later(10_000);
    await mac.watch();
    expect(open()).toEqual([]);
    expect(await seen(mac)).toMatchObject({ reachable: false, problem: OTHER_NETWORK, waits: 'network' });
    // A hotel that happens to use the same addresses as the office, and gives the very same one: only its router is another.
    network = { en0: [card('192.168.1.20', 24)] } as unknown as NetworkTable;
    later(10_000);
    await mac.watch();
    expect(open()).toEqual([]);
    expect(await seen(mac)).toMatchObject({ reachable: false, problem: OTHER_NETWORK, waits: 'network' });
    // Nothing but an admin opens it there: not time, and not somebody who sets up their sign-in.
    for (let i = 0; i < 12; i++) { later(10_000); await mac.watch(); }
    await mac.opened();
    expect(open()).toEqual([]);

    // Back in the office the door opens by itself.
    routers = new Map([['en0', 'a4:91:b1:00:00:01']]);
    for (let i = 0; i < 3; i++) { later(10_000); await mac.watch(); }
    expect(open()).toEqual(['192.168.1.20']);
    expect(await seen(mac)).toMatchObject({ reachable: true, problem: null, waits: null });
    expect(await mac.confirmNetwork()).toBe(false);

    // The office gets a new router. An admin says at the main computer that this is the office too.
    routers = new Map([['en0', 'f0:9f:c2:11:22:33']]);
    for (let i = 0; i < 7; i++) { later(10_000); await mac.watch(); }
    expect(open()).toEqual([]);
    // The page can ask about this one network by the name of its card and the address this computer has there.
    expect((await seen(mac)).otherNetworks).toEqual([{ card: 'en0', range: '192.168.1.0/24', address: '192.168.1.20' }]);
    expect(await mac.confirmNetwork({ range: '10.0.0.0/8' })).toBe(false);
    expect(open()).toEqual([]);
    expect(await mac.confirmNetwork({ range: '192.168.1.0/24' })).toBe(true);
    expect(open()).toEqual(['192.168.1.20']);
    expect(JSON.parse(readFileSync(join(folder, 'office-here.json'), 'utf8')).networks).toEqual([{ net: '192.168.1.0/24', gateway: 'f0:9f:c2:11:22:33' }, { net: '192.168.1.0/24', gateway: 'a4:91:b1:00:00:01' }]);
    await mac.stop();
    // Both are the office at the next start as well.
    const next = office({ windows: null, platform: 'darwin', routers: async () => routers });
    await next.start();
    expect(open()).toEqual(['192.168.1.20']);
    await next.stop();
  });

  it('keeps an open door when the router can not be seen for one look, and shuts it when it stays away', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    let routers: Routers | null = new Map([['en0', 'a4:91:b1:00:00:01']]);
    network = { en0: [card('192.168.1.20', 24)] } as unknown as NetworkTable;
    const mac = office({ windows: null, platform: 'darwin', routers: async () => routers });
    await turnedOn(mac);
    const door = lastDoor();
    // The system has forgotten the router's hardware address for a moment.
    routers = new Map([['en0', null]]);
    for (let i = 0; i < 6; i++) { later(10_000); await mac.watch(); }
    expect(lastDoor()).toBe(door);
    expect(open()).toEqual(['192.168.1.20']);
    // It stays away: this is no longer known to be the office.
    for (let i = 0; i < 4; i++) { later(10_000); await mac.watch(); }
    expect(open()).toEqual([]);
    expect(await seen(mac)).toMatchObject({ problem: ROUTER_NOT_SEEN, waits: 'network' });
    // Nothing was learned from such a moment: the note holds the office as it was, and no network without a router.
    expect(noteOf().networks).toEqual([{ net: '192.168.1.0/24', gateway: 'a4:91:b1:00:00:01' }]);
    routers = new Map([['en0', 'a4:91:b1:00:00:01']]);
    for (let i = 0; i < 3; i++) { later(10_000); await mac.watch(); }
    expect(open()).toEqual(['192.168.1.20']);
    // The way out of the network is gone altogether: the same patience, and then this is another network than the office.
    routers = new Map();
    for (let i = 0; i < 6; i++) { later(10_000); await mac.watch(); }
    expect(open()).toEqual(['192.168.1.20']);
    for (let i = 0; i < 4; i++) { later(10_000); await mac.watch(); }
    expect(open()).toEqual([]);
    expect(await seen(mac)).toMatchObject({ problem: OTHER_NETWORK, waits: 'network' });
    routers = new Map([['en0', 'a4:91:b1:00:00:01']]);
    for (let i = 0; i < 3; i++) { later(10_000); await mac.watch(); }
    expect(open()).toEqual(['192.168.1.20']);

    // A system that can't be asked for its routers at all. An open door stays open as long as the address is the same.
    const before = lastDoor();
    routers = null;
    for (let i = 0; i < 13; i++) { later(10_000); await mac.watch(); }
    expect(open()).toEqual(['192.168.1.20']);
    expect(lastDoor()).toBe(before);
    // A shut door is never opened by the range of addresses alone: not in another range, and not back in the range of the office.
    network = { en0: [card('172.20.3.4', 24)] } as unknown as NetworkTable;
    later(10_000);
    await mac.watch();
    expect(open()).toEqual([]);
    network = { en0: [card('192.168.1.20', 24)] } as unknown as NetworkTable;
    for (let i = 0; i < 7; i++) { later(10_000); await mac.watch(); }
    expect(open()).toEqual([]);
    expect(await seen(mac)).toMatchObject({ reachable: false, problem: ROUTER_NOT_SEEN, waits: 'network', otherNetworks: [{ card: 'en0', range: '192.168.1.0/24', address: '192.168.1.20' }] });
    expect(noteOf().networks).toEqual([{ net: '192.168.1.0/24', gateway: 'a4:91:b1:00:00:01' }]);
    // The router is seen again: the door opens by itself.
    routers = new Map([['en0', 'a4:91:b1:00:00:01']]);
    for (let i = 0; i < 3; i++) { later(10_000); await mac.watch(); }
    expect(open()).toEqual(['192.168.1.20']);
    // And a computer that wakes while its routers can't be asked keeps its door shut.
    routers = null;
    later(3600_000);
    await mac.watch();
    expect(open()).toEqual([]);
    await mac.stop();
  });

  it('writes a network down only with its router, also when the router is not seen in the moment an admin speaks', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // The team is turned on in a moment in which the hardware address of the router is not seen.
    let routers: Routers | null = new Map([['en0', null]]);
    network = { en0: [card('192.168.1.20', 24)] } as unknown as NetworkTable;
    const mac = office({ windows: null, platform: 'darwin', routers: async () => routers });
    await turnedOn(mac);
    // The admin sits here, in the office: the door is open. But no network is written down by such a moment.
    expect(open()).toEqual(['192.168.1.20']);
    expect(noteOf().networks).toEqual([]);
    expect(said).not.toContain('This network is remembered as the network of the office. In another one the door stays shut until an admin opens it there.');
    // Half a minute later the router is seen. The door stays as it is, and now the network is written down with its router.
    const door = lastDoor();
    routers = new Map([['en0', 'a4:91:b1:00:00:01']]);
    for (let i = 0; i < 3; i++) { later(10_000); await mac.watch(); }
    expect(lastDoor()).toBe(door);
    expect(open()).toEqual(['192.168.1.20']);
    expect(noteOf().networks).toEqual([{ net: '192.168.1.0/24', gateway: 'a4:91:b1:00:00:01' }]);
    expect(said).toContain('This network is remembered as the network of the office. In another one the door stays shut until an admin opens it there.');
    for (let i = 0; i < 12; i++) { later(10_000); await mac.watch(); }
    expect(open()).toEqual(['192.168.1.20']);
    expect(await seen(mac)).toMatchObject({ reachable: true, waits: null, otherNetwork: false, otherNetworks: [] });

    // The computer wakes in a café with the same range, whose router is not seen: no mark without a router is there to fit it.
    routers = new Map([['en0', null]]);
    later(3600_000);
    await mac.watch();
    expect(open()).toEqual([]);
    for (let i = 0; i < 12; i++) { later(10_000); await mac.watch(); }
    expect(open()).toEqual([]);
    expect(await seen(mac)).toMatchObject({ reachable: false, problem: ROUTER_NOT_SEEN, waits: 'network' });
    // An admin says at this computer that this is the office, while the router is still not seen: open now, written down when it is seen.
    expect(await mac.confirmNetwork({ range: '192.168.1.0/24' })).toBe(true);
    expect(open()).toEqual(['192.168.1.20']);
    expect(noteOf().networks).toEqual([{ net: '192.168.1.0/24', gateway: 'a4:91:b1:00:00:01' }]);
    routers = new Map([['en0', 'f0:9f:c2:11:22:33']]);
    for (let i = 0; i < 3; i++) { later(10_000); await mac.watch(); }
    expect(open()).toEqual(['192.168.1.20']);
    expect(noteOf().networks).toEqual([{ net: '192.168.1.0/24', gateway: 'f0:9f:c2:11:22:33' }, { net: '192.168.1.0/24', gateway: 'a4:91:b1:00:00:01' }]);
    // A word that was said while the router could not be seen does not outlast a sleep: nothing was written down for it.
    routers = new Map([['en0', null]]);
    later(3600_000);
    await mac.watch();
    expect(await mac.confirmNetwork({ range: '192.168.1.0/24' })).toBe(true);
    expect(open()).toEqual(['192.168.1.20']);
    later(3600_000);
    await mac.watch();
    expect(open()).toEqual([]);
    expect(noteOf().networks).toHaveLength(2);
    await mac.stop();
  });

  it('holds the same rule on Windows beside the kind of network, and never learns a network by itself', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const one = office();
    await turnedOn(one);
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(await seen(one)).toMatchObject({ reachable: true, waits: null, otherNetwork: false });
    // One more card, in a network nobody has called the office: the door stays as it is for the others, and the page can offer the admin to say so.
    network = { ...OFFICE_NET, 'Ethernet 2': [card('172.20.5.4', 24)] } as unknown as NetworkTable;
    windows = { ...allPrivate, networks: [...allPrivate.networks, { alias: 'Ethernet 2', category: 1 }] };
    later(10_000);
    await one.watch();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(await seen(one)).toMatchObject({ reachable: true, problem: null, waits: null, otherNetwork: true });
    expect(await one.confirmNetwork()).toBe(true);
    expect(open()).toEqual(['10.4.7.9', '172.20.5.4', '192.168.1.20']);
    expect(await seen(one)).toMatchObject({ reachable: true, waits: null, otherNetwork: false });
    // At home Windows calls the network private too. It has the same range as the office, and another router.
    windows = { ...allPrivate, gateways: [{ alias: 'Wi-Fi', mac: '00:1c:42:aa:bb:cc' }] };
    network = { 'Wi-Fi': OFFICE_NET['Wi-Fi'], lo: OFFICE_NET['lo'] } as NetworkTable;
    later(10_000);
    await one.watch();
    expect(open()).toEqual([]);
    expect(await seen(one)).toMatchObject({ reachable: false, problem: OTHER_NETWORK, waits: 'network', otherNetwork: true });
    await one.stop();
    // The program is started again there: still nothing is learned without the admin.
    const next = office();
    await next.start();
    expect(open()).toEqual([]);
    expect(await seen(next)).toMatchObject({ waits: 'network' });
    await next.stop();
    // A team that was turned on while the computer had no network has no office network yet: the admin says where it is.
    const fresh = mkdtempSync(join(tmpdir(), 'office-offline-'));
    network = { lo: OFFICE_NET['lo'] } as NetworkTable;
    const offline = office({ dataFolder: fresh });
    await offline.opened();
    expect(await seen(offline)).toMatchObject({ problem: NOT_CONNECTED, waits: null });
    network = OFFICE_NET;
    windows = allPrivate;
    later(40_000);
    await offline.watch();
    expect(open()).toEqual([]);
    // The page asks about each network by itself, with the name of its card and this computer's address there.
    expect(await seen(offline)).toMatchObject({ problem: OTHER_NETWORK, waits: 'network', otherNetworks: [{ card: 'Ethernet', range: '10.4.0.0/16', address: '10.4.7.9' }, { card: 'Wi-Fi', range: '192.168.1.0/24', address: '192.168.1.20' }] });
    // One yes is for one network: never for all that happen to be there.
    await expect(offline.confirmNetwork()).rejects.toMatchObject({ status: 409 });
    expect(open()).toEqual([]);
    expect(await offline.confirmNetwork({ range: '192.168.1.0/24' })).toBe(true);
    expect(open()).toEqual(['192.168.1.20']);
    expect(JSON.parse(readFileSync(join(fresh, 'office-here.json'), 'utf8')).networks).toEqual([{ net: '192.168.1.0/24', gateway: 'a4:91:b1:00:00:01' }]);
    expect(await seen(offline)).toMatchObject({ waits: null, otherNetwork: true, otherNetworks: [{ card: 'Ethernet', range: '10.4.0.0/16', address: '10.4.7.9' }] });
    expect(await offline.confirmNetwork()).toBe(true);
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    await offline.stop();
    rmSync(fresh, { recursive: true, force: true, maxRetries: 5 });
  });

  it('opens no door on the card of a program for far connections, which Windows calls like any other card', async () => {
    network = { ...OFFICE_NET, 'Ethernet 3': [card('10.99.0.5', 24, '00:05:9a:3c:7a:00')] } as unknown as NetworkTable;
    windows = {
      ...allPrivate, networks: [...allPrivate.networks, { alias: 'Ethernet 3', category: 2 }],
      cards: [{ name: 'Wi-Fi', description: 'Intel(R) Wi-Fi 6 AX201 160MHz', type: 71 }, { name: 'Ethernet', description: 'Realtek PCIe GbE Family Controller', type: 6 }, { name: 'Ethernet 3', description: 'Cisco AnyConnect Secure Mobility Client Virtual Miniport Adapter for Windows x64', type: 6 }],
    };
    const one = office();
    await one.opened();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    // Its network is not taken for a network of the office either.
    expect(JSON.parse(readFileSync(join(folder, 'office-here.json'), 'utf8')).networks.map((mark: { net: string }) => mark.net)).toEqual(['10.4.0.0/16', '192.168.1.0/24']);
    await one.stop();
    // Without the description nothing gives it away: that is why Windows is asked for it.
    windows = { ...windows, cards: [] };
    const elsewhere = mkdtempSync(join(tmpdir(), 'office-cards-'));
    const blind = office({ dataFolder: elsewhere });
    await blind.opened();
    expect(open()).toContain('10.99.0.5');
    await blind.stop();
    rmSync(elsewhere, { recursive: true, force: true, maxRetries: 5 });
  });

  it('remembers on this computer what belongs to this computer: the port, keeping awake, and the computers people worked at', async () => {
    const one = office();
    await one.opened();
    await one.setKeepAwake(true);
    // Whoever knows the id of the team can send any name. Only the work of somebody who is signed in puts a computer on the list.
    lastDoor().options.seen?.('192.168.1.99', 'SOMEBODY');
    await works(one, '192.168.1.99', 'NOT-SIGNED-IN', 401);
    await works(one, '192.168.1.99', 'SIGN-IN-PAGE', 200, '/api/team/state');
    expect(await one.view()).toMatchObject({ reachable: true, computers: [] });
    expect(one.forDesktop()).toEqual({ on: true, keepAwake: true, others: 0 });
    await works(one, '192.168.1.77', 'RECEPTION');
    await works(one, '192.168.1.78', '');
    clock.now = new Date(clock.now.getTime() + 5 * 60_000);
    await works(one, '192.168.1.77', 'RECEPTION');
    expect(one.forDesktop()).toEqual({ on: true, keepAwake: true, others: 1 });
    await one.stop();
    const file = JSON.parse(readFileSync(join(folder, 'office-here.json'), 'utf8')) as Record<string, unknown>;
    expect(file).toMatchObject({ port: 4621, keepAwake: true, lastAddresses: ['10.4.7.9', '192.168.1.20'] });
    expect(JSON.stringify(file)).not.toContain(TEAM);
    const next = office();
    await next.start();
    expect(await next.view()).toMatchObject({ keepAwake: true, computers: [{ name: 'RECEPTION', address: '192.168.1.77' }, { name: 'A computer', address: '192.168.1.78' }] });
    // After a day without anybody, a hint: another security program may be in the way.
    const quiet = office({ dataFolder: mkdtempSync(join(tmpdir(), 'office-quiet-')) });
    await quiet.opened();
    expect((await quiet.view()).problem).toBeNull();
    clock.now = new Date(clock.now.getTime() + 25 * 3600_000);
    expect(await quiet.view()).toMatchObject({ reachable: true, problem: 'Nobody has reached this computer yet. If another security program is installed here, allow Sales Suite there.' });
    await next.stop();
    await quiet.stop();
  });

  it('does at the main computer only what changes whom the door lets in, and tells another computer nothing about this one', async () => {
    const one = office();
    await one.opened();
    const [onRequest] = hooksOf.get(one)!['onRequest']!;
    const [onSend] = hooksOf.get(one)!['preSerialization']!;
    for (const [method, route] of [['POST', '/api/crm/team/office/here'], ['POST', '/api/crm/team/office/network'], ['POST', '/api/crm/team/office/new-connection'], ['PUT', '/api/crm/team/backup']] as const) {
      await expect(onRequest!(request(route, { through: true, method }))).rejects.toMatchObject({ status: 403, message: AT_THE_MAIN_COMPUTER });
      await expect(onRequest!(request(route, { method }))).resolves.toBeUndefined();
    }
    await expect(onRequest!(request('/api/shutdown', { through: true, method: 'POST' }))).rejects.toMatchObject({ status: 404 });
    // What everybody may do through the door stays open.
    await expect(onRequest!(request('/api/crm/team/office', { through: true }))).resolves.toBeUndefined();
    await expect(onRequest!(request('/api/crm/team/backup/now', { through: true, method: 'POST' }))).resolves.toBeUndefined();
    // The paths of the AI connection hold the name of the account on this computer: another computer has its own.
    const ai = { mode: 'ask', lastUsed: null, command: { node: 'C:\\Users\\dana\\AppData\\node.exe', script: 'C:\\Users\\dana\\AppData\\mcp.mjs' } };
    expect(await onSend!(request('/api/crm/ai', { through: true }), {}, ai)).toEqual({ mode: 'ask', lastUsed: null, command: null });
    expect(await onSend!(request('/api/crm/ai'), {}, ai)).toEqual(ai);
    // The desktop program's own answer never goes through the door.
    expect(await onSend!(request('/api/health'), {}, { ok: true, busy: false })).toEqual({ ok: true, busy: false, office: { on: true, keepAwake: false, others: 0 } });
    expect(await onSend!(request('/api/health', { through: true }), {}, { ok: true, busy: false })).toEqual({ ok: true, busy: false });
    // The page of the office reads whether it is shown at the main computer itself, where alone these things are done.
    const view = await one.view();
    expect(view).not.toHaveProperty('atMainComputer');
    expect(await onSend!(request('/api/crm/team/office'), {}, view)).toEqual({ ...view, atMainComputer: true });
    expect(await onSend!(request('/api/crm/team/office', { through: true }), {}, view)).toEqual({ ...view, atMainComputer: false });
    expect(await onSend!(request('/api/crm/team/backup/now', { through: true, method: 'POST' }), {}, view)).toEqual({ ...view, atMainComputer: false });
    expect(await onSend!(request('/api/crm/team/people', { through: true }), {}, { people: [] })).toEqual({ people: [] });
    await one.stop();
  });

  it('tells it also in the answers that the program sends as ready text, which is how the pages get theirs', async () => {
    // The real web server with the office joined to it. A header of this test says which request came through the door for the others.
    const app = Fastify();
    app.addHook('onRequest', async (asked) => { if (asked.headers['x-through-the-door'] === 'yes') cameThroughOffice(asked.raw.socket); });
    const one = new Office({ db, dataFolder: folder, canTurnOn: true, backup: async () => BACKUP, computerName: 'FRONT-DESK', platform: 'win32', patience: 1, interfaces: () => network, windows: async () => windows, machine: async () => machine, ready: async () => true, door: (options) => new MadeUpDoor(options) });
    one.attach(app);
    const ai = { mode: 'ask', lastUsed: null, command: { node: 'C:\\Users\\dana\\AppData\\node.exe', script: 'C:\\Users\\dana\\AppData\\mcp.mjs' } };
    const ready = (answer: unknown) => JSON.stringify(answer);
    app.get('/api/crm/ai', async (_asked, reply) => reply.type('application/json; charset=utf-8').send(ready(ai)));
    app.put('/api/crm/ai', async (_asked, reply) => reply.type('application/json; charset=utf-8').send(Buffer.from(ready(ai))));
    for (const path of ['/api/crm/team/office', '/api/crm/team/office/network', '/api/crm/team/backup', '/api/crm/team/backup/now']) app.get(path, async (_asked, reply) => reply.type('application/json; charset=utf-8').send(ready(await one.view())));
    app.get('/api/crm/team/office/connection', async (_asked, reply) => reply.type('application/json; charset=utf-8').send(ready({ text: 'SalesSuiteTeam1/…' })));
    app.get('/api/this-computer', async () => ({ ai: ai.command }));
    app.post('/api/this-computer', async (_asked, reply) => reply.type('application/json; charset=utf-8').send(ready({ ai: ai.command })));
    app.get('/api/crm/team/people', async (_asked, reply) => reply.type('application/json; charset=utf-8').send(ready({ computerName: 'not the office', reachable: true })));
    app.get('/api/crm/team/office/refused', async (_asked, reply) => reply.code(403).type('application/json; charset=utf-8').send(ready({ message: AT_THE_MAIN_COMPUTER, computerName: 'x', reachable: false })));
    await one.opened();
    const get = async (url: string, through: boolean, method: 'GET' | 'PUT' | 'POST' = 'GET') => {
      const answer = await app.inject({ method, url, headers: through ? { 'x-through-the-door': 'yes' } : {} });
      // The length that is announced is the length of what is sent.
      expect(Number(answer.headers['content-length'])).toBe(Buffer.byteLength(answer.payload));
      return JSON.parse(answer.payload) as Record<string, unknown>;
    };
    try {
      // The paths of the AI connection hold the name of the account on this computer: another computer is told none.
      expect(await get('/api/crm/ai', false)).toEqual(ai);
      expect(await get('/api/crm/ai', true)).toEqual({ ...ai, command: null });
      expect(await get('/api/crm/ai', true, 'PUT')).toEqual({ ...ai, command: null });
      expect(await get('/api/crm/ai', false, 'PUT')).toEqual(ai);
      // The same paths, as the page for an AI connection asks for them. The route decides, not the address as it was written.
      expect(await get('/api/this-computer', false)).toEqual({ ai: ai.command });
      for (const url of ['/api/this-computer', '/api/this-computer?x=1', '/api/%74his-computer']) expect(await get(url, true), url).toEqual({ ai: null });
      expect(await get('/api/this-computer', true, 'POST')).toEqual({ ai: null });
      expect(await get('/api/this-computer', false, 'POST')).toEqual({ ai: ai.command });
      // The page of the office is told where it is shown.
      // (The list of computers grows with each request of this test that came through the door.)
      const view = { ...(JSON.parse(ready(await one.view())) as Record<string, unknown>), computers: expect.any(Array) };
      for (const path of ['/api/crm/team/office', '/api/crm/team/office/network', '/api/crm/team/backup', '/api/crm/team/backup/now']) {
        expect(await get(path, false), path).toEqual({ ...view, atMainComputer: true });
        expect(await get(path, true), path).toEqual({ ...view, atMainComputer: false });
      }
      // Other answers go out as they are.
      expect(await get('/api/crm/team/office/connection', true)).toEqual({ text: 'SalesSuiteTeam1/…' });
      expect(await get('/api/crm/team/people', true)).toEqual({ computerName: 'not the office', reachable: true });
      expect(await get('/api/crm/team/office/refused', true)).toEqual({ message: AT_THE_MAIN_COMPUTER, computerName: 'x', reachable: false });
    } finally {
      await one.stop();
      await app.close();
    }
  });

  it('answers nothing that came through a program that passes requests on, while a team works here', async () => {
    const one = office();
    const [onRequest] = hooksOf.get(one)!['onRequest']!;
    const through = (headers: Record<string, string>) => onRequest!(request('/api/crm/session', { headers }));
    await one.start();
    await one.opened();
    for (const headers of [{ 'x-forwarded-for': '203.0.113.9' }, { 'cf-connecting-ip': '203.0.113.9' }, { forwarded: 'for=203.0.113.9' }, { via: '1.1 tunnel' }, { 'x-forwarded-host': 'example.com' }] as Record<string, string>[]) {
      await expect(through(headers)).rejects.toMatchObject({ status: 403, message: expect.stringContaining('it answers only to this computer itself and to the computers of the team') });
    }
    await expect(through({ cookie: 'a=b' })).resolves.toBeUndefined();
    await one.stop();
    // One person may have such a program in front of their own data: that is theirs to decide.
    await turnTeamOn(db, TEAM, 'solo');
    const alone = office();
    const [own] = hooksOf.get(alone)!['onRequest']!;
    await alone.start();
    await expect(own!(request('/api/crm/session', { headers: { 'x-forwarded-for': '203.0.113.9' } }))).resolves.toBeUndefined();
    await alone.stop();
  });

  it('tells a server apart from an office', async () => {
    await turnTeamOn(db, TEAM, 'server');
    const server = office({ canTurnOn: false });
    await server.start();
    expect(MadeUpDoor.made).toHaveLength(0);
    expect(await server.view()).toEqual({ mode: 'server', canTurnOn: false, computerName: 'FRONT-DESK', reachable: true, problem: null, keepAwake: false, backup: BACKUP, computers: [], waits: null, otherNetwork: false, otherNetworks: [], looking: false, firewallHint: null });
    await server.stop();
  });

  it('writes its note for this computer whole or not at all: beside it first, onto the disk, and then in its place', async () => {
    const note = join(folder, 'office-here.json');
    // What the disk holds in the moment the new note is forced onto it.
    const probe = await openFile(join(folder, 'probe'), 'w');
    const handles = Object.getPrototypeOf(probe) as { sync(): Promise<void> };
    await probe.close();
    const forced: string[] = [];
    const sync = vi.spyOn(handles, 'sync').mockImplementation(async () => {
      forced.push(`${existsSync(`${note}.part`) && readFileSync(`${note}.part`, 'utf8').endsWith('}\n') ? 'the new note lies beside it' : 'nothing lies beside it'}, ${existsSync(note) ? `the note says ${String(noteOf().keepAwake)}` : 'there is no note yet'}`);
    });
    try {
      const one = office();
      await one.opened();
      expect(forced.length).toBeGreaterThan(0);
      expect(forced[0]).toBe('the new note lies beside it, there is no note yet');
      await one.setKeepAwake(true);
      forced.length = 0;
      await one.setKeepAwake(false);
      // The old note was still whole while the new one went onto the disk: a power cut leaves one of the two.
      expect(forced).toEqual(['the new note lies beside it, the note says true']);
      expect(noteOf().keepAwake).toBe(false);
      await one.stop();
    } finally {
      sync.mockRestore();
    }
    expect(existsSync(`${note}.part`)).toBe(false);
    // A click that can't be written down is not shown as done.
    mkdirSync(`${note}.part`);
    const next = office();
    await next.start();
    await expect(next.setKeepAwake(true)).rejects.toMatchObject({ status: 503 });
    expect(await next.view()).toMatchObject({ keepAwake: false });
    expect(noteOf().keepAwake).toBe(false);
    await next.stop();
    rmSync(`${note}.part`, { recursive: true });
  });

  it('never takes an empty or damaged note for a strange computer: an admin says whether it is the main computer it always was', async () => {
    const note = join(folder, 'office-here.json'), pem = join(folder, 'office', 'office.pem');
    const one = office();
    await one.opened();
    const cert = await certOf(one);
    await one.stop();
    const key = readFileSync(pem, 'utf8');
    // A power cut left the note empty or cut off. The certificate beside it is fine.
    for (const damaged of ['', '{ "port": 46', '[]', 'null', '"text"']) {
      writeFileSync(note, damaged);
      said.length = 0;
      const made = MadeUpDoor.made.length;
      const next = office();
      await next.start();
      expect(MadeUpDoor.made, damaged).toHaveLength(made);
      // No stranger: the question is whether this is still the main computer, and "yes" keeps everything.
      expect(await seen(next), damaged).toMatchObject({ reachable: false, waits: 'same-computer', problem: SAME_COMPUTER_ASK, otherNetworks: BOTH });
      expect(said.join('\n')).toContain('What this computer remembered about its office is lost, and a certificate is there.');
      expect(said.join('\n')).not.toContain('did not begin on this computer');
      await expect(next.joinText(null)).rejects.toMatchObject({ status: 409, message: SAME_COMPUTER_ASK });
      // Nothing opens the door but the admin's word, and nothing is written meanwhile: not by a click, a look, or the end of the program.
      await expect(next.setKeepAwake(true)).rejects.toMatchObject({ status: 503, message: SAME_COMPUTER_ASK });
      await next.watch();
      await next.opened();
      await next.settled();
      expect(await next.confirmNetwork()).toBe(false);
      expect(MadeUpDoor.made).toHaveLength(made);
      await next.stop();
      expect(readFileSync(note, 'utf8')).toBe(damaged);
      expect(readFileSync(pem, 'utf8')).toBe(key);
    }

    // Yes: the certificate stays, so everybody who joined still gets in. The networks that the question named are the office again.
    const same = office();
    await same.start();
    expect(await same.confirmSame(BOTH)).toBe(true);
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(lastDoor().options.pem).toBe(key);
    expect(await certOf(same)).toBe(cert);
    expect(await seen(same)).toMatchObject({ reachable: true, waits: null, problem: null });
    expect(await same.confirmSame()).toBe(false);
    expect(await same.confirmHere()).toBe(false);
    await same.stop();
    expect(noteOf()).toMatchObject({ machine: THIS_MACHINE, networks: [{ net: '10.4.0.0/16', gateway: 'a4:91:b1:00:00:02' }, { net: '192.168.1.0/24', gateway: 'a4:91:b1:00:00:01' }] });
    expect(readFileSync(pem, 'utf8')).toBe(key);
    // The next start asks nothing.
    const after = office();
    await after.start();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(await certOf(after)).toBe(cert);
    await after.stop();

    // No, the data was brought here from another computer: this computer makes a certificate of its own, as after a backup.
    writeFileSync(note, '');
    const other = office();
    await other.start();
    expect(await other.view()).toMatchObject({ waits: 'same-computer' });
    expect(await other.confirmHere(BOTH)).toBe(true);
    expect(await certOf(other)).not.toBe(cert);
    expect(await other.view()).toMatchObject({ reachable: true, problem: FROM_BACKUP, waits: null });
    await other.stop();

    // The note is lost and no certificate is beside it: nothing is left to keep, so the question is that of a new main computer.
    writeFileSync(note, '');
    rmSync(join(folder, 'office'), { recursive: true });
    said.length = 0;
    const bare = office();
    await bare.start();
    expect(await seen(bare)).toMatchObject({ reachable: false, waits: 'main-computer', problem: FROM_BACKUP_ASK });
    expect(await bare.confirmSame()).toBe(false);
    expect(readFileSync(note, 'utf8')).toBe('');
    await bare.stop();

    // For one person without a team a lost note holds nothing worth a question.
    await turnTeamOn(db, TEAM, 'solo');
    const alone = office();
    await alone.start();
    await alone.setKeepAwake(true);
    expect(noteOf()).toEqual({ keepAwake: true });
    await alone.stop();
  });

  it('keeps the door shut while its note can not be read, writes nothing over it, and goes on as before when it can', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const note = join(folder, 'office-here.json'), pem = join(folder, 'office', 'office.pem');
    const one = office();
    await turnedOn(one);
    await one.setKeepAwake(true);
    await works(one, '192.168.1.77', 'RECEPTION');
    await one.stop();
    const written = readFileSync(note, 'utf8'), key = readFileSync(pem, 'utf8');
    // At the next start the note is there and can't be read: another program holds it.
    renameSync(note, `${note}.kept`);
    mkdirSync(note);
    said.length = 0;
    const made = MadeUpDoor.made.length;
    const next = office();
    await next.start();
    expect(MadeUpDoor.made).toHaveLength(made);
    expect(await seen(next)).toMatchObject({ reachable: false, waits: null, problem: NOTE_HELD });
    expect(said.join('\n')).toMatch(/What this computer remembers about its office could not be read \((EISDIR|EPERM|EACCES)\)\. The door stays shut, the file is left as it is, and it is tried again\./);
    expect(said.join('\n')).not.toContain('did not begin on this computer');
    // No stranger and no question, no text for joining, and nothing is written over what could not be read.
    expect(await next.confirmHere()).toBe(false);
    expect(await next.confirmSame()).toBe(false);
    expect(await next.confirmNetwork()).toBe(false);
    await expect(next.joinText(null)).rejects.toMatchObject({ status: 503, message: NOTE_HELD });
    await expect(next.setKeepAwake(false)).rejects.toMatchObject({ status: 503, message: NOTE_HELD });
    await expect(next.newConnection('0'.repeat(32))).rejects.toMatchObject({ status: 503, message: NOTE_HELD });
    expect(existsSync(`${note}.part`)).toBe(false);
    expect(readFileSync(pem, 'utf8')).toBe(key);
    expect((await teamState(db)).teamId).toBe(TEAM);
    // The other program lets go. Half a minute later the door is open, with the same certificate and everything this computer remembered.
    later(10_000);
    await next.watch();
    expect(MadeUpDoor.made).toHaveLength(made);
    rmSync(note, { recursive: true });
    renameSync(`${note}.kept`, note);
    for (let i = 0; i < 3; i++) { later(10_000); await next.watch(); }
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(lastDoor().options.pem).toBe(key);
    expect(await seen(next)).toMatchObject({ reachable: true, problem: null, waits: null, keepAwake: true, computers: [{ name: 'RECEPTION', address: '192.168.1.77' }] });
    await next.stop();
    expect(readFileSync(note, 'utf8')).toBe(written);

    // The same when the note is held while a team is being turned on again: nothing is learned from a note that was not read.
    renameSync(note, `${note}.kept`);
    mkdirSync(note);
    await turnTeamOn(db, TEAM, 'solo');
    const third = office();
    await third.start();
    await turnTeamOn(db, TEAM);
    await third.opened();
    expect(await seen(third)).toMatchObject({ reachable: false, problem: NOTE_HELD });
    rmSync(note, { recursive: true });
    renameSync(`${note}.kept`, note);
    for (let i = 0; i < 3; i++) { later(10_000); await third.watch(); }
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(lastDoor().options.pem).toBe(key);
    await third.stop();
    expect(readFileSync(note, 'utf8')).toBe(written);
  });

  it('asks before it opens a door with a data folder that was copied from another computer, and asks whether it is the same computer when it can not read the machine', async () => {
    const note = join(folder, 'office-here.json');
    const one = office();
    await one.opened();
    const cert = await certOf(one);
    await one.stop();
    // The note names its machine, by hashes only.
    expect(noteOf().machine).toEqual(THIS_MACHINE);
    const written = readFileSync(note, 'utf8');

    // The whole folder goes to a new computer: a program that moves everything over did it, or somebody by hand. Note and certificate come along.
    const copy = mkdtempSync(join(tmpdir(), 'office-copy-'));
    cpSync(folder, copy, { recursive: true });
    machine = OTHER_MACHINE;
    said.length = 0;
    const made = MadeUpDoor.made.length;
    const copied = office({ dataFolder: copy });
    await copied.start();
    expect(MadeUpDoor.made).toHaveLength(made);
    expect(said.join('\n')).toContain('The data folder of this team was copied here from another computer.');
    // The same question as after a backup, and the same answer: a certificate of its own, so the old computer and this one are never both the main computer.
    expect(await seen(copied)).toMatchObject({ reachable: false, problem: FROM_BACKUP_ASK, waits: 'main-computer' });
    await expect(copied.joinText(null)).rejects.toMatchObject({ status: 409, message: FROM_BACKUP_ASK });
    expect(await copied.confirmSame()).toBe(false);
    await copied.watch();
    await copied.opened();
    await copied.settled();
    expect(MadeUpDoor.made).toHaveLength(made);
    expect(await copied.confirmHere(BOTH)).toBe(true);
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(await certOf(copied)).not.toBe(cert);
    expect(noteOf(copy).machine).toEqual(OTHER_MACHINE);
    await copied.stop();
    const settled = office({ dataFolder: copy });
    await settled.start();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(await settled.view()).toMatchObject({ waits: null });
    await settled.stop();

    // A copy of the whole disk takes the id of the installed system along: the machine itself tells.
    machine = { hardware: OTHER_MACHINE.hardware!, system: THIS_MACHINE.system! };
    const imaged = office();
    await imaged.start();
    expect(await seen(imaged)).toMatchObject({ reachable: false, waits: 'main-computer' });
    await imaged.stop();
    // The old computer itself with its system put on anew: no question.
    machine = { hardware: THIS_MACHINE.hardware!, system: OTHER_MACHINE.system! };
    const renewed = office();
    await renewed.start();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(await certOf(renewed)).toBe(cert);
    await renewed.stop();
    // The note knows the system as it is now: a later start at which only the system can be read still finds the same computer.
    expect(noteOf().machine).toEqual({ hardware: THIS_MACHINE.hardware, system: OTHER_MACHINE.system });
    const renewedNote = readFileSync(note, 'utf8');
    expect(renewedNote).not.toBe(written);
    // A start at which nothing of the machine can be read, or the reading fails: nothing tells this computer from a copy of
    // it, so an admin is asked whether it is still the same. The note stays as it is, and so does the certificate.
    for (const reading of [async () => ({}), async () => { throw new Error('blocked'); }] as (() => Promise<MachineMark>)[]) {
      const blind = office({ machine: reading });
      await blind.start();
      expect(open()).toEqual([]);
      expect(await seen(blind)).toMatchObject({ reachable: false, waits: 'same-computer', problem: SAME_COMPUTER_UNSURE, otherNetworks: [] });
      await expect(blind.joinText(null)).rejects.toMatchObject({ status: 409, message: SAME_COMPUTER_UNSURE });
      await blind.stop();
    }
    expect(readFileSync(note, 'utf8')).toBe(renewedNote);

    // A note from before the machine was written down learns it, each kind when it can be read. From then on a copy is known.
    const { machine: _was, ...older } = noteOf();
    writeFileSync(note, JSON.stringify(older));
    machine = { system: THIS_MACHINE.system! };
    const learning = office();
    await learning.start();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    await learning.stop();
    expect(noteOf().machine).toEqual({ system: THIS_MACHINE.system });
    machine = THIS_MACHINE;
    const knowing = office();
    await knowing.start();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    await knowing.stop();
    expect(noteOf().machine).toEqual(THIS_MACHINE);
    machine = { system: OTHER_MACHINE.system! };
    const elsewhere = office();
    await elsewhere.start();
    expect(await seen(elsewhere)).toMatchObject({ reachable: false, waits: 'main-computer' });
    await elsewhere.stop();
    rmSync(copy, { recursive: true, force: true, maxRetries: 5 });
  });

  it('asks also on a computer that was a main computer before, when the data of the team names another one', async () => {
    await db.query('CREATE TABLE team_settings (key text PRIMARY KEY, value jsonb NOT NULL)');
    const named = async (): Promise<unknown> => (await db.query<{ value: unknown }>("SELECT value FROM team_settings WHERE key = 'office-main-computer'")).rows[0]?.value ?? null;
    // A computer that was the main computer of this team once, for a trial. It keeps its note and its certificate.
    const trialFolder = mkdtempSync(join(tmpdir(), 'office-trial-'));
    machine = OTHER_MACHINE;
    const trial = office({ dataFolder: trialFolder });
    await trial.opened();
    const trialCert = noteOf(trialFolder).cert;
    await trial.stop();
    expect(await named()).toBe(trialCert);
    // The team then works on another main computer, and its data says so. It travels with every backup.
    machine = THIS_MACHINE;
    const main = office();
    await main.opened();
    const mainCert = noteOf().cert;
    expect(mainCert).not.toBe(trialCert);
    expect(await named()).toBe(mainCert);
    await main.stop();
    // The same computer at its next start, also after its own backup was put back: no question.
    const again = office();
    await again.start();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    await again.stop();

    // The data is put back on the computer of the trial. Its own note and certificate fit each other, but the data names another main computer.
    machine = OTHER_MACHINE;
    said.length = 0;
    const made = MadeUpDoor.made.length;
    const back = office({ dataFolder: trialFolder });
    await back.start();
    expect(MadeUpDoor.made).toHaveLength(made);
    expect(said.join('\n')).toContain('The data of this team names another computer as its main computer.');
    expect(await seen(back)).toMatchObject({ reachable: false, problem: FROM_BACKUP_ASK, waits: 'main-computer' });
    await expect(back.joinText(null)).rejects.toMatchObject({ status: 409 });
    // The admin says that this is the main computer now: a new certificate, and the data names this computer from then on.
    expect(await back.confirmHere(BOTH)).toBe(true);
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    const newCert = noteOf(trialFolder).cert;
    expect(newCert).not.toBe(trialCert);
    expect(newCert).not.toBe(mainCert);
    expect(await named()).toBe(newCert);
    await back.stop();
    const settled = office({ dataFolder: trialFolder });
    await settled.start();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    await settled.stop();

    // Data that does not name a main computer yet learns it at the next start.
    await db.query('DELETE FROM team_settings');
    const learning = office({ dataFolder: trialFolder });
    await learning.start();
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    expect(await named()).toBe(newCert);
    await learning.stop();
    // A new connection names the computer by its new certificate.
    const renewed = office({ dataFolder: trialFolder });
    await renewed.start();
    await renewed.newConnection('b'.repeat(32));
    expect(await named()).toBe(noteOf(trialFolder).cert);
    expect(await named()).not.toBe(newCert);
    await renewed.stop();

    // A lost note beside a certificate that the data does not name: "still the same computer" is refused, whatever is said.
    machine = THIS_MACHINE;
    writeFileSync(join(folder, 'office-here.json'), '');
    const lost = office();
    await lost.start();
    expect(await lost.view()).toMatchObject({ waits: 'same-computer' });
    await expect(lost.confirmSame()).rejects.toMatchObject({ status: 409, message: FROM_BACKUP_ASK });
    expect(open()).toEqual([]);
    expect(await lost.view()).toMatchObject({ waits: 'main-computer', problem: FROM_BACKUP_ASK });
    expect(readFileSync(join(folder, 'office-here.json'), 'utf8')).toBe('');
    await lost.stop();
    await db.query('DROP TABLE team_settings');
    rmSync(trialFolder, { recursive: true, force: true, maxRetries: 5 });
  });

  it('shuts the door of a computer that wakes before it asks the database or the system anything', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const order: string[] = [];
    const watched = { query: (...given: unknown[]) => { order.push(`the database is asked while the door is ${lastDoor()?.port ? 'open' : 'shut'}`); return (db.query as (...all: unknown[]) => unknown)(...given); } };
    const one = office({ db: watched as never });
    await turnedOn(one);
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    later(10_000);
    order.length = 0;
    await one.watch();
    expect(order[0]).toBe('the database is asked while the door is open');
    // The lid was shut for an hour.
    later(3600_000);
    order.length = 0;
    const questions = asked.length;
    const waking = one.watch();
    expect(open()).toEqual([]);
    await waking;
    expect(order[0]).toBe('the database is asked while the door is shut');
    expect(asked.length).toBeGreaterThan(questions);
    expect(open()).toEqual(['10.4.7.9', '192.168.1.20']);
    await one.stop();
  });

  it('judges whose data it holds also when a team is turned on while the program runs, or when its admin gets ready later', async () => {
    const note = join(folder, 'office-here.json'), pem = join(folder, 'office', 'office.pem');
    const both = ['10.4.7.9', '192.168.1.20'];
    // A team begins on this computer: neither note nor certificate is there, nothing is asked, and the network of that moment is its office.
    const one = office();
    await turnedOn(one);
    expect(open()).toEqual(both);
    expect(noteOf().networks).toHaveLength(2);
    const cert = await certOf(one);
    const key = readFileSync(pem, 'utf8');
    // The same computer turns its team off and on again, while the program runs and after a start for one person: no question, and nobody joins again.
    await one.closed();
    await turnTeamOn(db, TEAM, 'solo');
    await turnTeamOn(db, TEAM);
    await one.opened();
    expect(open()).toEqual(both);
    expect(await certOf(one)).toBe(cert);
    await one.closed();
    await turnTeamOn(db, TEAM, 'solo');
    await one.stop();
    const sameOne = office();
    await sameOne.start();
    await turnTeamOn(db, TEAM);
    await sameOne.opened();
    expect(open()).toEqual(both);
    expect(await certOf(sameOne)).toBe(cert);
    expect(await sameOne.view()).toMatchObject({ waits: null, problem: null });
    await sameOne.closed();
    await turnTeamOn(db, TEAM, 'solo');
    await sameOne.stop();
    expect(said.join('\n')).not.toContain('copied here');

    // The team is off, and everything goes to a new computer, note and certificate with it. There the team is turned on.
    const moved = mkdtempSync(join(tmpdir(), 'office-moved-'));
    cpSync(folder, moved, { recursive: true });
    machine = OTHER_MACHINE;
    said.length = 0;
    const made = MadeUpDoor.made.length;
    const there = office({ dataFolder: moved });
    await there.start();
    await turnTeamOn(db, TEAM);
    await there.opened();
    // The question comes at once, on the first day, and no door ever opens with the certificate of the old computer.
    expect(MadeUpDoor.made).toHaveLength(made);
    expect(said.join('\n')).toContain('The data folder of this team was copied here from another computer.');
    expect(await seen(there)).toMatchObject({ reachable: false, problem: FROM_BACKUP_ASK, waits: 'main-computer', otherNetworks: BOTH });
    await expect(there.joinText(null)).rejects.toMatchObject({ status: 409, message: FROM_BACKUP_ASK });
    await there.stop();
    // The next start asks the same.
    const nextDay = office({ dataFolder: moved });
    await nextDay.start();
    expect(MadeUpDoor.made).toHaveLength(made);
    expect(await seen(nextDay)).toMatchObject({ reachable: false, waits: 'main-computer' });
    expect(readFileSync(join(moved, 'office', 'office.pem'), 'utf8')).toBe(key);
    // After the answer this computer has a certificate of its own, at this start and at every later one.
    expect(await nextDay.confirmHere(BOTH)).toBe(true);
    expect(open()).toEqual(both);
    const own = await certOf(nextDay);
    expect(own).not.toBe(cert);
    await nextDay.stop();
    const settled = office({ dataFolder: moved });
    await settled.start();
    expect(open()).toEqual(both);
    expect(await certOf(settled)).toBe(own);
    expect(await settled.view()).toMatchObject({ waits: null });
    await settled.stop();

    // A copy of the folder that was made while the team was on. At the copy somebody turns the team off to work alone, and turns it on again after a restart.
    const copy = mkdtempSync(join(tmpdir(), 'office-copy-'));
    cpSync(folder, copy, { recursive: true });
    await turnTeamOn(db, TEAM, 'solo');
    const alone = office({ dataFolder: copy });
    await alone.start();
    await turnTeamOn(db, TEAM);
    const before = MadeUpDoor.made.length;
    await alone.opened();
    expect(MadeUpDoor.made).toHaveLength(before);
    expect(await seen(alone)).toMatchObject({ reachable: false, problem: FROM_BACKUP_ASK, waits: 'main-computer' });
    await expect(alone.joinText(null)).rejects.toMatchObject({ status: 409, message: FROM_BACKUP_ASK });
    await alone.stop();
    // The same when the team is on in the data, no admin can sign in at the start, and one gets ready later. No text goes out before that either.
    const unready = office({ dataFolder: copy, ready: async () => false });
    await unready.start();
    await expect(unready.joinText(null)).rejects.toMatchObject({ status: 409, message: NO_ADMIN_YET });
    await unready.opened();
    expect(MadeUpDoor.made).toHaveLength(before);
    expect(await seen(unready)).toMatchObject({ reachable: false, waits: 'main-computer' });
    await unready.stop();
    const unreadyNext = office({ dataFolder: copy });
    await unreadyNext.start();
    expect(MadeUpDoor.made).toHaveLength(before);
    expect(await seen(unreadyNext)).toMatchObject({ reachable: false, waits: 'main-computer' });
    await unreadyNext.stop();
    expect(readFileSync(join(copy, 'office', 'office.pem'), 'utf8')).toBe(key);

    // A note that can't be read in the moment the team is turned on is judged as soon as it can be.
    const held = mkdtempSync(join(tmpdir(), 'office-copy-'));
    cpSync(folder, held, { recursive: true });
    renameSync(join(held, 'office-here.json'), join(held, 'kept.json'));
    mkdirSync(join(held, 'office-here.json'));
    await turnTeamOn(db, TEAM, 'solo');
    const holding = office({ dataFolder: held });
    await holding.start();
    await turnTeamOn(db, TEAM);
    await holding.opened();
    expect(await holding.view()).toMatchObject({ reachable: false, problem: NOTE_HELD });
    await expect(holding.joinText(null)).rejects.toMatchObject({ status: 503, message: NOTE_HELD });
    rmSync(join(held, 'office-here.json'), { recursive: true });
    renameSync(join(held, 'kept.json'), join(held, 'office-here.json'));
    await holding.opened();
    expect(MadeUpDoor.made).toHaveLength(before);
    expect(await seen(holding)).toMatchObject({ reachable: false, problem: FROM_BACKUP_ASK, waits: 'main-computer' });
    await holding.stop();

    // Data that names another main computer, on a computer whose own note and certificate fit each other: asked when the admin gets ready, and at the next start.
    machine = THIS_MACHINE;
    await db.query('CREATE TABLE team_settings (key text PRIMARY KEY, value jsonb NOT NULL)');
    await db.query("INSERT INTO team_settings (key, value) VALUES ('office-main-computer', $1::jsonb)", [JSON.stringify('ab:'.repeat(31) + 'ab')]);
    said.length = 0;
    const named = office({ ready: async () => false });
    await named.start();
    await expect(named.joinText(null)).rejects.toMatchObject({ status: 409, message: NO_ADMIN_YET });
    await named.opened();
    expect(MadeUpDoor.made).toHaveLength(before);
    expect(said.join('\n')).toContain('The data of this team names another computer as its main computer.');
    expect(await seen(named)).toMatchObject({ reachable: false, waits: 'main-computer' });
    await named.stop();
    // And when a team is turned on with such data.
    await turnTeamOn(db, TEAM, 'solo');
    const namedAlone = office();
    await namedAlone.start();
    await turnTeamOn(db, TEAM);
    await namedAlone.opened();
    expect(MadeUpDoor.made).toHaveLength(before);
    expect(await seen(namedAlone)).toMatchObject({ reachable: false, waits: 'main-computer' });
    await namedAlone.stop();
    await db.query('DROP TABLE team_settings');

    // A lost note beside a certificate asks at the turning on what it asks at a start.
    writeFileSync(note, '');
    await turnTeamOn(db, TEAM, 'solo');
    const lost = office();
    await lost.start();
    await turnTeamOn(db, TEAM);
    await lost.opened();
    expect(MadeUpDoor.made).toHaveLength(before);
    expect(await seen(lost)).toMatchObject({ reachable: false, waits: 'same-computer', problem: SAME_COMPUTER_ASK });
    await lost.stop();
    expect(readFileSync(note, 'utf8')).toBe('');
    // A lost note with no certificate beside it holds nothing of a team: the team begins here.
    rmSync(join(folder, 'office'), { recursive: true });
    await turnTeamOn(db, TEAM, 'solo');
    const fresh = office();
    await fresh.start();
    await turnTeamOn(db, TEAM);
    await fresh.opened();
    expect(open()).toEqual(both);
    expect(await certOf(fresh)).not.toBe(cert);
    await fresh.stop();
    for (const folderMade of [moved, copy, held]) rmSync(folderMade, { recursive: true, force: true, maxRetries: 5 });
  });

  it('takes with an answer about the computer only the networks that the question named, and with one yes one network', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const note = join(folder, 'office-here.json');
    // Data from a backup, on a computer in two networks. The page asked while the computer was only in the Wi-Fi, so its question named that one.
    const one = office();
    await one.start();
    expect(await seen(one)).toMatchObject({ waits: 'main-computer', otherNetworks: BOTH });
    expect(await one.confirmHere([WIFI])).toBe(true);
    expect(open()).toEqual(['192.168.1.20']);
    expect(noteOf().networks).toEqual([{ net: '192.168.1.0/24', gateway: 'a4:91:b1:00:00:01' }]);
    // The cable waits for a question of its own.
    expect(await seen(one)).toMatchObject({ waits: null, otherNetwork: true, otherNetworks: [CABLE] });
    await one.stop();

    // An answer that names no network takes none, and none that this computer was not seen in. The question about the network follows.
    rmSync(note);
    rmSync(join(folder, 'office'), { recursive: true });
    const bare = office();
    await bare.start();
    const GUESTS = { card: 'Guests', range: '192.168.5.0/24', address: '192.168.5.7' };
    expect(await bare.confirmHere([GUESTS, { ...WIFI, address: '192.168.1.99' }, { ...CABLE, card: 'Wi-Fi' }])).toBe(true);
    expect(open()).toEqual([]);
    expect(noteOf().networks).toEqual([]);
    expect(await seen(bare)).toMatchObject({ reachable: false, problem: OTHER_NETWORK, waits: 'network', otherNetworks: BOTH });
    // The computer gets into the network that the request had made up: it is not taken.
    network = { ...OFFICE_NET, Guests: [card('192.168.5.7', 24)] } as unknown as NetworkTable;
    windows = { ...allPrivate, networks: [...allPrivate.networks, { alias: 'Guests', category: 1 }], gateways: [...ROUTERS, { alias: 'Guests', mac: '00:1c:42:aa:bb:cc' }] };
    later(10_000);
    await bare.watch();
    expect(open()).toEqual([]);
    expect((await seen(bare)).otherNetworks).toEqual([CABLE, WIFI, GUESTS]);
    expect(noteOf().networks).toEqual([]);
    // One yes, one network.
    expect(await bare.confirmNetwork(CABLE)).toBe(true);
    expect(open()).toEqual(['10.4.7.9']);
    expect(noteOf().networks).toEqual([{ net: '10.4.0.0/16', gateway: 'a4:91:b1:00:00:02' }]);
    await bare.stop();
    network = OFFICE_NET;
    windows = allPrivate;
    const next = office();
    await next.start();
    expect(open()).toEqual(['10.4.7.9']);
    await next.stop();

    // A network that Windows calls public is in no question. A request that names it all the same does not get it taken, also not when Windows calls it private later.
    rmSync(note);
    rmSync(join(folder, 'office'), { recursive: true });
    windows = { ...allPrivate, networks: [{ alias: 'Wi-Fi', category: 0 }, { alias: 'Ethernet', category: 1 }] };
    const guarded = office();
    await guarded.start();
    expect(await seen(guarded)).toMatchObject({ waits: 'main-computer', otherNetworks: [CABLE] });
    expect(await guarded.confirmHere([CABLE, WIFI])).toBe(true);
    expect(open()).toEqual(['10.4.7.9']);
    windows = allPrivate;
    for (let i = 0; i < 7; i++) { later(10_000); await guarded.watch(); }
    expect(open()).toEqual(['10.4.7.9']);
    expect(await seen(guarded)).toMatchObject({ otherNetworks: [WIFI] });
    expect(noteOf().networks).toEqual([{ net: '10.4.0.0/16', gateway: 'a4:91:b1:00:00:02' }]);
    await guarded.stop();

    // The note is lost, and the computer is in a café. "Still the main computer" keeps the certificate and takes no network that the answer did not name.
    const cert = noteOf().cert;
    writeFileSync(note, '');
    const CAFE = { card: 'Wi-Fi', range: '172.20.3.0/24', address: '172.20.3.9' };
    network = { 'Wi-Fi': [card('172.20.3.9', 24)] } as unknown as NetworkTable;
    windows = { ...allPrivate, gateways: [{ alias: 'Wi-Fi', mac: '00:1c:42:aa:bb:cc' }] };
    const cafe = office();
    await cafe.start();
    expect(await seen(cafe)).toMatchObject({ waits: 'same-computer', otherNetworks: [CAFE] });
    expect(await cafe.confirmSame()).toBe(true);
    expect(open()).toEqual([]);
    expect(noteOf()).toMatchObject({ cert, networks: [] });
    expect(await seen(cafe)).toMatchObject({ reachable: false, waits: 'network', otherNetworks: [CAFE] });
    await cafe.stop();

    // Cable and a Wi-Fi for guests with the same range of addresses, behind two routers that nobody has called the office.
    const WIRE = { card: 'Ethernet', range: '192.168.8.0/24', address: '192.168.8.20' }, AIR = { card: 'Wi-Fi', range: '192.168.8.0/24', address: '192.168.8.21' };
    network = { Ethernet: [card('192.168.8.20', 24)], 'Wi-Fi': [card('192.168.8.21', 24)] } as unknown as NetworkTable;
    windows = { ...allPrivate, gateways: [{ alias: 'Ethernet', mac: 'f0:9f:c2:00:00:01' }, { alias: 'Wi-Fi', mac: 'f0:9f:c2:00:00:02' }] };
    const two = office();
    await two.start();
    expect(await seen(two)).toMatchObject({ reachable: false, waits: 'network', otherNetworks: [WIRE, AIR] });
    // By the range alone, or by nothing, it could be either: nothing is taken.
    await expect(two.confirmNetwork({ range: '192.168.8.0/24' })).rejects.toMatchObject({ status: 409 });
    await expect(two.confirmNetwork()).rejects.toMatchObject({ status: 409 });
    expect(open()).toEqual([]);
    // Another address than the one that was shown is not the network that was shown.
    expect(await two.confirmNetwork({ ...WIRE, address: '192.168.8.21' })).toBe(false);
    expect(await two.confirmNetwork({ ...WIRE, range: '192.168.0.0/16' })).toBe(false);
    expect(open()).toEqual([]);
    expect(await two.confirmNetwork(WIRE)).toBe(true);
    expect(open()).toEqual(['192.168.8.20']);
    expect(noteOf().networks).toEqual([{ net: '192.168.8.0/24', gateway: 'f0:9f:c2:00:00:01' }]);
    expect(await seen(two)).toMatchObject({ reachable: true, otherNetworks: [AIR] });
    await two.stop();

    // A yes while the router can't be seen holds for that card with that address. Another network of the same range that the computer gets into is not written down with it.
    let routers: Routers = new Map([['en0', null]]);
    network = { en0: [card('192.168.9.20', 24)] } as unknown as NetworkTable;
    const mac = office({ windows: null, platform: 'darwin', routers: async () => routers });
    await mac.start();
    const EN0 = { card: 'en0', range: '192.168.9.0/24', address: '192.168.9.20' };
    expect(await seen(mac)).toMatchObject({ reachable: false, problem: ROUTER_NOT_SEEN, waits: 'network', otherNetworks: [EN0] });
    expect(await mac.confirmNetwork(EN0)).toBe(true);
    expect(open()).toEqual(['192.168.9.20']);
    const written = noteOf().networks;
    for (const [name, address] of [['en1', '192.168.9.30'], ['en0', '192.168.9.31']] as const) {
      network = { [name]: [card(address, 24)] } as unknown as NetworkTable;
      routers = new Map([[name, 'f0:9f:c2:00:00:09']]);
      later(10_000);
      await mac.watch();
      expect(open(), name).toEqual([]);
      expect(await seen(mac), name).toMatchObject({ reachable: false, waits: 'network', otherNetworks: [{ card: name, range: '192.168.9.0/24', address }] });
      expect(noteOf().networks, name).toEqual(written);
    }
    await mac.stop();
  });

  it('names its certificate in the data of the team before it opens a door with it, and asks nothing again when that could not be written', async () => {
    await db.query('CREATE TABLE team_settings (key text PRIMARY KEY, value jsonb NOT NULL)');
    const pem = join(folder, 'office', 'office.pem');
    const both = ['10.4.7.9', '192.168.1.20'];
    const inData = async (): Promise<unknown> => (await db.query<{ value: unknown }>("SELECT value FROM team_settings WHERE key = 'office-main-computer'")).rows[0]?.value ?? null;
    // A database that can't write down the main computer for a while.
    let writes = false;
    const stuck = { query: (...given: unknown[]) => (!writes && String(given[0]).startsWith('INSERT INTO team_settings') ? Promise.reject(new Error('the disk is full')) : (db.query as (...all: unknown[]) => unknown)(...given)) } as never;
    const trouble = /^The certificate of this computer could not be made, read or written down\./;

    // In the moment a team is turned on: no door, no certificate that the data does not name, and no text.
    const one = office({ db: stuck });
    await turnedOn(one);
    expect(open()).toEqual([]);
    expect(MadeUpDoor.made).toHaveLength(0);
    expect((await seen(one)).problem).toMatch(trouble);
    expect(said.join('\n')).toContain('The main computer could not be written into the data of the team (the disk is full).');
    expect(said.join('\n')).not.toContain('at the next start');
    expect(existsSync(pem)).toBe(false);
    expect(noteOf().cert).toBeUndefined();
    expect(await inData()).toBeNull();
    await expect(one.joinText(null)).rejects.toMatchObject({ status: 503 });
    expect(existsSync(pem)).toBe(false);
    // The data can be written again: "Look Again" opens the door, and data and note name the same certificate.
    writes = true;
    await one.closed();
    await one.opened();
    expect(open()).toEqual(both);
    const cert = noteOf().cert;
    expect(cert).toMatch(/^[0-9A-Fa-f:]{32,}$/);
    expect(await inData()).toBe(cert);
    await one.stop();

    // "This is the main computer now" on another computer, in a moment in which the data can't be written.
    const other = mkdtempSync(join(tmpdir(), 'office-moved-'));
    machine = OTHER_MACHINE;
    writes = false;
    const moved = office({ dataFolder: other, db: stuck });
    await moved.start();
    expect(await seen(moved)).toMatchObject({ waits: 'main-computer' });
    expect(await moved.confirmHere(BOTH)).toBe(true);
    expect(open()).toEqual([]);
    expect((await seen(moved)).problem).toMatch(trouble);
    // The data still names the old main computer, and no certificate was given out that it does not name. What the admin said is written down.
    expect(await inData()).toBe(cert);
    expect(noteOf(other).cert).toBeUndefined();
    expect(noteOf(other).networks).toHaveLength(2);
    expect(existsSync(join(other, 'office', 'office.pem'))).toBe(false);
    await moved.stop();
    // The next start knows what the admin said here: no question once more. The certificate is made as soon as the data can be written.
    const stillStuck = office({ dataFolder: other, db: stuck });
    await stillStuck.start();
    expect(open()).toEqual([]);
    expect(await seen(stillStuck)).toMatchObject({ reachable: false, waits: null });
    expect((await stillStuck.view()).problem).toMatch(trouble);
    expect(existsSync(join(other, 'office', 'office.pem'))).toBe(false);
    await stillStuck.stop();
    writes = true;
    const well = office({ dataFolder: other, db: stuck });
    await well.start();
    expect(open()).toEqual(both);
    expect(await well.view()).toMatchObject({ reachable: true, waits: null, problem: FROM_BACKUP });
    const own = noteOf(other).cert;
    expect(own).not.toBe(cert);
    expect(await inData()).toBe(own);
    expect(noteOf(other)).not.toHaveProperty('renews');
    await well.stop();

    // A new connection in such a moment: the same. The next start makes the certificate and asks nothing.
    writes = false;
    const renewing = office({ dataFolder: other, db: stuck });
    await renewing.start();
    expect(open()).toEqual(both);
    await renewing.newConnection('b'.repeat(32));
    expect(open()).toEqual([]);
    expect((await seen(renewing)).problem).toMatch(trouble);
    expect(await inData()).toBe(own);
    expect(noteOf(other).cert).toBeUndefined();
    await renewing.stop();
    writes = true;
    const renewed = office({ dataFolder: other, db: stuck });
    await renewed.start();
    expect(open()).toEqual(both);
    expect(await renewed.view()).toMatchObject({ waits: null });
    expect(noteOf(other).cert).not.toBe(own);
    expect(await inData()).toBe(noteOf(other).cert);
    await renewed.stop();
    // Such a note on another machine is a copy like any other: there an admin is asked.
    const { cert: _made, ...without } = noteOf(other);
    writeFileSync(join(other, 'office-here.json'), JSON.stringify({ ...without, renews: true }));
    rmSync(join(other, 'office'), { recursive: true });
    machine = THIS_MACHINE;
    const third = office({ dataFolder: other });
    await third.start();
    expect(await seen(third)).toMatchObject({ reachable: false, waits: 'main-computer' });
    await third.stop();

    // The note can't be written after the data was: the data names again what it named before, and nothing new stays behind.
    await db.query("UPDATE team_settings SET value = $1::jsonb WHERE key = 'office-main-computer'", [JSON.stringify(cert)]);
    rmSync(join(folder, 'office'), { recursive: true });
    mkdirSync(join(folder, 'office-here.json.part'));
    const again = office();
    await again.start();
    expect(open()).toEqual([]);
    expect((await seen(again)).problem).toMatch(trouble);
    expect(await inData()).toBe(cert);
    expect(noteOf().cert).toBe(cert);
    expect(existsSync(pem)).toBe(false);
    await again.stop();
    rmSync(join(folder, 'office-here.json.part'), { recursive: true });
    const healed = office();
    await healed.start();
    expect(open()).toEqual(both);
    expect(noteOf().cert).not.toBe(cert);
    expect(await inData()).toBe(noteOf().cert);
    await healed.stop();
    await db.query('DROP TABLE team_settings');
    rmSync(other, { recursive: true, force: true, maxRetries: 5 });
  });

  it('takes a network card it knows as a sign of the same computer, reads a missing id again, and asks when nothing tells', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const both = ['10.4.7.9', '192.168.1.20'];
    const CARDS = [hashOfId('card', '3c:22:fb:00:00:01'), hashOfId('card', '3c:22:fb:00:00:02')], NEW_CARD = hashOfId('card', '3c:22:fb:00:00:09');
    const whole: MachineMark = { ...THIS_MACHINE, cards: CARDS };
    /** Time passes in the steps of the watch: no step is long enough to count as sleep. */
    const pass = async (one: Office, seconds: number): Promise<void> => { for (let gone = 0; gone < seconds; gone += 10) { later(10_000); await one.watch(); } };
    machine = whole;
    const one = office();
    await turnedOn(one);
    const cert = await certOf(one);
    await one.stop();
    expect(noteOf().machine).toEqual(whole);

    // A start at which the machine does not give its id, as in the first minutes of a system that still sets itself up. A card it knows is in use: the same computer.
    let reads = 0;
    let reading: MachineMark = { system: THIS_MACHINE.system!, cards: [CARDS[1]!, NEW_CARD] };
    const read = async (): Promise<MachineMark> => { reads += 1; return reading; };
    const slow = office({ machine: read });
    await slow.start();
    expect(open()).toEqual(both);
    expect(reads).toBe(1);
    // The card that is new is known from now on. The id that could not be read stays as it was written.
    expect(noteOf().machine).toEqual({ ...THIS_MACHINE, cards: [NEW_CARD, ...CARDS] });
    // The id is asked for again after three minutes, then after six more, and so on: not at every look.
    await pass(slow, 170);
    expect(reads).toBe(1);
    await pass(slow, 20);
    expect(reads).toBe(2);
    await pass(slow, 340);
    expect(reads).toBe(2);
    await pass(slow, 20);
    expect(reads).toBe(3);
    expect(open()).toEqual(both);
    // Then the machine answers, and it is another one: a copy of the whole disk, on a computer that carries a card of the old one. The door shuts.
    reading = { hardware: OTHER_MACHINE.hardware!, system: THIS_MACHINE.system!, cards: [CARDS[1]!] };
    await pass(slow, 730);
    expect(reads).toBe(4);
    expect(open()).toEqual([]);
    expect(await seen(slow)).toMatchObject({ reachable: false, waits: 'main-computer', problem: FROM_BACKUP_ASK });
    await pass(slow, 3600);
    expect(reads).toBe(4);
    await slow.stop();
    // On the right machine the id comes at a later reading, and nothing changes. Then it is not asked for again.
    reads = 0;
    reading = { system: THIS_MACHINE.system!, cards: [CARDS[0]!] };
    const late = office({ machine: read });
    await late.start();
    reading = whole;
    const door = lastDoor();
    await pass(late, 190);
    expect(reads).toBe(2);
    expect(lastDoor()).toBe(door);
    expect(open()).toEqual(both);
    await pass(late, 3600);
    expect(reads).toBe(2);
    await late.stop();

    // The id can't be read and none of the cards it knows is in use: nothing tells this computer from a copy on another one. The door stays shut, and an admin is asked.
    reads = 0;
    reading = { system: THIS_MACHINE.system!, cards: [hashOfId('card', '3c:22:fb:00:00:77')] };
    const made = MadeUpDoor.made.length;
    said.length = 0;
    const unsure = office({ machine: read });
    await unsure.start();
    expect(MadeUpDoor.made).toHaveLength(made);
    expect(said.join('\n')).toContain('The id of this computer could not be read, and none of the network cards it knows is in use.');
    // The note stays with its networks, so the question names none.
    expect(await seen(unsure)).toMatchObject({ reachable: false, waits: 'same-computer', problem: SAME_COMPUTER_UNSURE, otherNetworks: [] });
    await expect(unsure.joinText(null)).rejects.toMatchObject({ status: 409, message: SAME_COMPUTER_UNSURE });
    await expect(unsure.setKeepAwake(true)).resolves.toBeUndefined();
    // Three minutes later the machine gives its id, and it is the same: the door opens by itself, with the same certificate.
    reading = whole;
    await pass(unsure, 190);
    expect(reads).toBe(2);
    expect(open()).toEqual(both);
    expect(await certOf(unsure)).toBe(cert);
    expect(await unsure.view()).toMatchObject({ waits: null });
    await unsure.setKeepAwake(false);
    await unsure.stop();

    // Or an admin answers. Yes: the note stays with its networks, and so does the certificate.
    reading = { system: THIS_MACHINE.system! };
    const asking = office({ machine: read });
    await asking.start();
    expect(await seen(asking)).toMatchObject({ waits: 'same-computer', problem: SAME_COMPUTER_UNSURE });
    expect(await asking.confirmSame()).toBe(true);
    expect(open()).toEqual(both);
    expect(await certOf(asking)).toBe(cert);
    expect(noteOf().networks).toHaveLength(2);
    expect(await asking.view()).toMatchObject({ waits: null, problem: null });
    // The id is still read again. When it is another machine's, the yes does not hold: the door shuts.
    reading = { hardware: OTHER_MACHINE.hardware!, system: THIS_MACHINE.system! };
    await pass(asking, 190);
    expect(open()).toEqual([]);
    expect(await seen(asking)).toMatchObject({ reachable: false, waits: 'main-computer' });
    await asking.stop();
    // No, the data came from another computer: a certificate of its own, as after a backup.
    reading = { system: THIS_MACHINE.system! };
    const denying = office({ machine: read });
    await denying.start();
    expect(await seen(denying)).toMatchObject({ waits: 'same-computer', otherNetworks: [] });
    // The question named no network, so none is taken with the answer, whatever the request says: the networks of the note were those of the other computer.
    expect(await denying.confirmHere(BOTH)).toBe(true);
    expect(open()).toEqual([]);
    expect(await seen(denying)).toMatchObject({ reachable: false, waits: 'network', otherNetworks: BOTH });
    expect(await denying.confirmNetwork(CABLE)).toBe(true);
    expect(await denying.confirmNetwork(WIFI)).toBe(true);
    expect(open()).toEqual(both);
    expect(await certOf(denying)).not.toBe(cert);
    await denying.stop();
    // A note that names no machine at all has nothing to compare: it learns what can be read, as before.
    const { machine: _was, ...older } = noteOf();
    writeFileSync(join(folder, 'office-here.json'), JSON.stringify(older));
    reading = { cards: [NEW_CARD] };
    const learning = office({ machine: read });
    await learning.start();
    expect(open()).toEqual(both);
    await learning.stop();
    expect(noteOf().machine).toEqual({ cards: [NEW_CARD] });
  });

  it('judges whose data it holds also in a program whose pages are not joined to the office: no door, and a text only for data of its own', async () => {
    // A team is turned on in such a program, which was never started as the installed one is: no door, but the text for joining is there.
    const plain = office({}, false);
    await plain.opened();
    expect(MadeUpDoor.made).toHaveLength(0);
    expect(await seen(plain)).toMatchObject({ reachable: false, problem: 'Team mode is not completely turned on yet.', waits: null });
    expect(await certOf(plain)).not.toBe('');
    const { cert } = noteOf();
    expect(cert).toMatch(/^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/);
    await plain.stop();
    // The same folder on another computer: no text with the certificate of the first one.
    machine = OTHER_MACHINE;
    const copy = office({}, false);
    await copy.opened();
    await expect(copy.joinText(null)).rejects.toMatchObject({ status: 409, message: FROM_BACKUP_ASK });
    expect(await seen(copy)).toMatchObject({ reachable: false, problem: FROM_BACKUP_ASK, waits: 'main-computer' });
    expect(noteOf().cert).toBe(cert);
    await copy.stop();
  });

  it('says in the first moments of a start that it is still starting, and not that something is wrong', async () => {
    const one = office();
    await turnedOn(one);
    await one.stop();
    // Windows takes its time with the first answer.
    let answer!: (given: WindowsAnswer | null) => void;
    const slow = office({ windows: () => new Promise<WindowsAnswer | null>((done) => { answer = done; }) });
    const starting = slow.start();
    await vi.waitFor(() => expect(answer).toBeDefined());
    expect(await slow.view()).toMatchObject({ reachable: false, problem: STILL_STARTING, waits: null });
    expect(STILL_STARTING).toBe('Sales Suite is still starting. Try again in a moment.');
    answer(allPrivate);
    await starting;
    expect(await slow.view()).toMatchObject({ reachable: true, problem: null });
    await slow.stop();
    // When Windows gave no answer, the page says so, as before.
    const silent = office({ windows: async () => null });
    await silent.start();
    expect(await silent.view()).toMatchObject({ reachable: false, problem: WINDOWS_WORDS['no-answer'] });
    await silent.stop();
    // The same on a Mac, where the routers are asked: not "no address of an office network" before anything was looked at.
    let found!: (routers: Routers) => void;
    const mac = office({ windows: null, platform: 'darwin', routers: () => new Promise<Routers>((done) => { found = done; }) });
    const macStarting = mac.start();
    await vi.waitFor(() => expect(found).toBeDefined());
    expect(await mac.view()).toMatchObject({ reachable: false, problem: STILL_STARTING });
    found(new Map());
    await macStarting;
    expect((await mac.view()).problem).not.toBe(STILL_STARTING);
    await mac.stop();
  });
});
