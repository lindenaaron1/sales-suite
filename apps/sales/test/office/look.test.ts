import { X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { connect, createServer } from 'node:tls';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NetworkTable } from '../../src/server/office/addresses.js';
import { makeCertificate, type OfficeCertificate } from '../../src/server/office/certificate.js';
import { OfficeDoor } from '../../src/server/office/door.js';
import { Finder, firstRight, greet, mayLookAt, MOST_REMEMBERED, MOST_SEARCHED, networkOf, sayHello, searchAddresses, searchGround, searchPlaces, trustOnly, type Joined, type Place } from '../../src/server/office/look.js';
import type { NetworkMark } from '../../src/server/office/network.js';
import { pemOf } from '../../src/server/office/text.js';
import { freePort, INNER } from './world.js';

const TEAM = 'team-0123456789abcdef';

describe('finding the main computer again', () => {
  let right: OfficeCertificate, wrong: OfficeCertificate;
  let door: OfficeDoor, falseDoor: OfficeDoor;
  let port: number, falsePort: number, closed: number;
  let joined: Joined;
  let asked = 0;
  const made = (pem: string, at: () => number, count = false): OfficeDoor => new OfficeDoor({
    pem, teamId: TEAM, lets: () => true, handle: (_req, res) => { res.end('{}'); }, seen: () => { if (count) asked += 1; },
    hello: () => ({ ok: true, app: 'sales-suite', version: '1.0.0', name: 'FRONT-DESK', at: ['127.0.0.1', '192.168.1.20', '8.8.8.8'], port: at() }),
  });

  beforeAll(async () => {
    [right, wrong] = [await makeCertificate(), await makeCertificate()];
    [port, falsePort, closed] = [await freePort(), await freePort(), await freePort()];
    door = made(right.pem, () => port);
    falseDoor = made(wrong.pem, () => falsePort, true);
    await door.open([INNER], port);
    await falseDoor.open([INNER], falsePort);
    joined = { v: 1, id: TEAM, cert: right.cert, at: ['127.0.0.1'], name: 'FRONT-DESK', port, program: '1.0.0' };
  });
  afterAll(async () => { await door.close(); await falseDoor.close(); });

  it('tells the right computer from another one and from silence by the greeting alone', async () => {
    const trust = trustOnly(right.cert);
    expect(await greet({ host: '127.0.0.1', port }, trust)).toBe('right');
    expect(await greet({ host: '127.0.0.1', port: falsePort }, trust)).toBe('other');
    expect(await greet({ host: '127.0.0.1', port: closed }, trust)).toBe('silent');
    expect(await sayHello({ host: '127.0.0.1', port }, trust, TEAM, 'RECEPTION')).toEqual({ version: '1.0.0', name: 'FRONT-DESK', at: ['127.0.0.1', '192.168.1.20'], port });
    expect(await sayHello({ host: '127.0.0.1', port: falsePort }, trust, TEAM, 'RECEPTION')).toBe('other');
    expect(await sayHello({ host: '127.0.0.1', port: closed }, trust, TEAM, 'RECEPTION')).toBe('silent');
    // With the wrong id of the team the right computer says nothing about itself.
    expect(await sayHello({ host: '127.0.0.1', port }, trust, 'another-team-0123456789', 'RECEPTION')).toBe('other');
    expect(asked).toBe(0);
  });

  it('looks only at this computer and at private networks, never at the internet', () => {
    expect(['127.0.0.1', '10.1.2.3', '172.16.0.9', '192.168.1.20', '169.254.7.7'].map(mayLookAt)).toEqual([true, true, true, true, true]);
    expect(['8.8.8.8', '100.64.0.1', '172.32.0.1', 'example.com', '::1', 'fe80::1', ''].map(mayLookAt)).toEqual(Array(7).fill(false));
  });

  it('finds it at its last address, and learns its present addresses from itself', async () => {
    const learned: Joined[] = [];
    const finder = new Finder({ joined, computer: 'RECEPTION', learned: (now) => learned.push(now), ownAddresses: () => [], every: 100 });
    await finder.start();
    expect([finder.state, finder.place, finder.looked]).toEqual(['here', { host: '127.0.0.1', port }, true]);
    expect(learned.at(-1)).toMatchObject({ at: ['127.0.0.1', '192.168.1.20'], port });
    finder.stop();
  });

  it('believes only the one certificate, whatever else the computer trusts', () => {
    const trust = trustOnly(right.cert);
    expect(trust).toMatchObject({ ca: pemOf(right.cert), minVersion: 'TLSv1.3', rejectUnauthorized: true });
    expect(trust.checkServerIdentity('any name', { fingerprint256: new X509Certificate(pemOf(right.cert)).fingerprint256 })).toBeUndefined();
    // A certificate that the list of trusted ones lets through is still not the main computer.
    expect(trust.checkServerIdentity('any name', { fingerprint256: new X509Certificate(pemOf(wrong.cert)).fingerprint256 })).toBeInstanceOf(Error);
    expect(trust.checkServerIdentity('any name', { fingerprint256: '' })).toBeInstanceOf(Error);
    // And it names no server: whoever answers at an address that is tried learns nothing from the greeting.
    expect(trust).not.toHaveProperty('servername');
  });

  it('sends no name of a server in its greeting, neither when it searches nor when it asks', async () => {
    // Called only for a greeting that names a server.
    const names: string[] = [];
    const listener = createServer({ key: right.pem, cert: right.pem, minVersion: 'TLSv1.3', SNICallback: (name, done) => { names.push(name); done(null); } }, (socket) => { socket.end('HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n'); });
    listener.on('tlsClientError', () => undefined);
    listener.listen({ host: '127.0.0.1', port: 0 });
    await once(listener, 'listening');
    const place = { host: '127.0.0.1', port: (listener.address() as { port: number }).port };
    try {
      expect(await greet(place, trustOnly(right.cert))).toBe('right');
      expect(await sayHello(place, trustOnly(right.cert), TEAM, 'RECEPTION')).toBe('other');
      expect(names).toEqual([]);
      // A greeting with a name in it would have been seen here.
      const named = connect({ ...place, ...trustOnly(right.cert), servername: 'office.example' });
      await Promise.race([once(named, 'secureConnect'), once(named, 'close')]).catch(() => undefined);
      named.destroy();
      expect(names).toEqual(['office.example']);
    } finally {
      listener.close();
    }
  });

  it('finds it by its name when its address is new', async () => {
    const names: string[] = [];
    const resolve = async (name: string) => { names.push(name); return name === 'FRONT-DESK.local' ? ['127.0.0.1', '8.8.8.8'] : []; };
    const finder = new Finder({ joined: { ...joined, at: ['192.168.77.77'] }, computer: 'RECEPTION', ownAddresses: () => [{ name: 'lo', address: '127.0.0.9', bits: 24 }], resolve });
    await finder.look();
    expect(finder.state).toBe('here');
    expect(names).toEqual(['FRONT-DESK', 'FRONT-DESK.local']);
    finder.stop();
  }, 30_000);

  it('asks nobody for the name and searches nowhere in a network that is no office', async () => {
    const names: string[] = [], looked: Place[][] = [];
    const clock = { now: 1_000_000 };
    // In a café: this computer has no address in a network of the kind an office has.
    const finder = new Finder({
      joined: { ...joined, at: ['192.168.77.77'], port: 4625 }, computer: 'RECEPTION', now: () => clock.now, ownAddresses: () => [],
      resolve: async (name) => { names.push(name); return ['127.0.0.1']; }, among: async (places) => { looked.push([...places]); return { found: null, others: 0 }; },
    });
    for (let i = 0; i < 4; i++) { await finder.look(); clock.now += 400_000; }
    expect(finder.state).toBe('away');
    expect(names).toEqual([]);
    // Only the last address of the main computer, on the ports its door may have: it could be right there.
    expect(new Set(looked.flat().map((place) => place.host))).toEqual(new Set(['192.168.77.77']));
    expect(looked.map((places) => places.length)).toEqual([1, 10, 1, 10, 1, 10, 1, 10]);
    finder.stop();
  });

  it('searches the neighbours seldom, never more than 254 addresses, the nearest first, and one more port after a search that found nothing', async () => {
    const looked: Place[][] = [];
    const clock = { now: 1_000_000 };
    let askedOwn = 0;
    const own = [{ name: 'Wi-Fi', address: '192.168.1.77', bits: 24 }, { name: 'Ethernet', address: '10.4.7.9', bits: 16 }];
    const finder = new Finder({
      joined: { ...joined, at: ['192.168.1.20'], port: 4625 }, computer: 'RECEPTION', now: () => clock.now, resolve: async () => [],
      ownAddresses: () => { askedOwn += 1; return own; }, among: async (places) => { looked.push([...places]); return { found: null, others: 0 }; },
    });
    const wide = (): Place[][] => looked.filter((places) => places.length > 10);
    await finder.look();
    // Not at once: the main computer may only be busy.
    expect(wide()).toHaveLength(0);
    clock.now += 21_000;
    await finder.look();
    expect(wide()).toHaveLength(1);
    const first = wide()[0]!;
    expect(first).toHaveLength(MOST_SEARCHED);
    expect(new Set(first.map((place) => place.host)).size).toBe(254);
    expect(new Set(first.map((place) => place.port))).toEqual(new Set([4625]));
    // Around the place it was seen at last, then around this computer, and a second card gets what is left.
    expect(first.slice(0, 3).map((place) => place.host)).toEqual(['192.168.1.20', '192.168.1.19', '192.168.1.21']);
    expect(first.at(-1)!.host).toMatch(/^10\.4\.7\.(8|10)$/);
    expect(first.every((place) => place.host !== '192.168.1.77' && place.host !== '10.4.7.9')).toBe(true);
    // Every five seconds a look, and no search among the neighbours for a minute.
    for (let i = 0; i < 11; i++) { clock.now += 5000; await finder.look(); }
    expect(wide()).toHaveLength(1);
    clock.now += 6000;
    await finder.look();
    expect(wide()).toHaveLength(2);
    // The same addresses, now on a second port as well: the door may have had to take another one.
    expect(wide()[1]).toHaveLength(2 * MOST_SEARCHED);
    expect([...new Set(wide()[1]!.map((place) => place.port))]).toEqual([4625, 4621]);
    clock.now += 61_000;
    await finder.look();
    expect([...new Set(wide()[2]!.map((place) => place.port))]).toEqual([4625, 4622]);
    // Away for more than ten minutes: every five minutes only.
    clock.now += 600_000;
    await finder.look();
    expect(wide()).toHaveLength(4);
    for (let i = 0; i < 4; i++) { clock.now += 61_000; await finder.look(); }
    expect(wide()).toHaveLength(4);
    clock.now += 61_000;
    await finder.look();
    expect(wide()).toHaveLength(5);
    // Which networks may be searched is asked once a minute at most: on Windows the asking takes a moment.
    expect(askedOwn).toBeGreaterThanOrEqual(8);
    expect(askedOwn).toBeLessThanOrEqual(wide().length + 12);
    finder.stop();
  });

  it('never searches more than 254 addresses, however many cards and last places there are', () => {
    const own = [{ name: 'a', address: '10.1.2.3', bits: 8 }, { name: 'b', address: '172.16.5.5', bits: 12 }, { name: 'c', address: '192.168.1.77', bits: 24 }, { name: 'd', address: '192.168.9.9', bits: 22 }];
    const last = Array.from({ length: 16 }, (_, i) => `10.${i + 1}.0.50`);
    const places = searchPlaces(own, last);
    expect(places).toHaveLength(254);
    expect(new Set(places).size).toBe(254);
    expect(places[0]).toBe('10.1.0.50');
    expect(places.every(mayLookAt)).toBe(true);
    // A small network is searched whole, and nothing beyond it.
    expect(searchPlaces([{ name: 'c', address: '192.168.1.130', bits: 26 }], ['8.8.8.8', '192.168.1.200'])).toHaveLength(61);
    expect(searchPlaces([], ['192.168.1.20'])).toEqual([]);
  });

  it('searches on Windows in a network that Windows calls private or the network of a firm, and in the one the main computer answered in before', async () => {
    const card = (address: string, bits: number) => ({ address, family: 'IPv4', cidr: `${address}/${bits}`, mac: '3c:22:fb:00:00:01', internal: false, netmask: '' });
    const table = { 'Wi-Fi': [card('192.168.1.77', 24)], Ethernet: [card('10.4.7.9', 16)], 'Ethernet 3': [card('10.99.0.5', 24)] } as unknown as NetworkTable;
    const answer = { networks: [{ alias: 'Wi-Fi', category: 0 }, { alias: 'Ethernet', category: 1 }, { alias: 'Ethernet 3', category: 2 }], cards: [{ name: 'Ethernet 3', description: 'Fortinet Virtual Ethernet Adapter (NDIS 6.30)', type: 6 }], rules: [], profiles: {}, firewallRead: false };
    const questions: unknown[] = [];
    const ask = async (question?: { firewall?: boolean }) => { questions.push(question); return answer; };
    // Not in the café's Wi-Fi, and not through the card of a program for far connections.
    expect((await searchAddresses('win32', ask, table)).map((one) => one.address)).toEqual(['10.4.7.9']);
    // The firewall has nothing to say about a search: only the quick question is asked.
    expect(questions).toEqual([{ firewall: false }]);
    expect(await searchAddresses('win32', async () => null, table)).toEqual([]);
    expect(await searchAddresses('win32', async () => { throw new Error('no PowerShell'); }, table)).toEqual([]);
    // Other systems have no such word for a network: every private one on a real card.
    expect((await searchAddresses('darwin', ask, table)).map((one) => one.address)).toEqual(['10.4.7.9', '10.99.0.5', '192.168.1.77']);
    expect(questions).toHaveLength(1);

    // Windows takes a new network for public by itself, also the Wi-Fi of the office, and nobody at this computer was told to
    // change that. The network in which the main computer answered before is searched, whatever Windows calls it.
    const office: NetworkMark = { net: '192.168.1.0/24', gateway: 'a4:91:b1:00:0c:01' };
    const seen = { ...answer, gateways: [{ alias: 'Wi-Fi', mac: 'a4:91:b1:00:0c:01' }, { alias: 'Ethernet', mac: '00:1c:42:aa:bb:cc' }] };
    expect(await searchGround([office], 'win32', async () => seen, table)).toEqual({ addresses: [{ name: 'Ethernet', address: '10.4.7.9', bits: 16 }, { name: 'Wi-Fi', address: '192.168.1.77', bits: 24 }], leftOut: false });
    expect((await searchAddresses('win32', async () => seen, table, [office])).map((one) => one.address)).toEqual(['10.4.7.9', '192.168.1.77']);
    // A café with the same range of addresses has another router: nobody is asked for the main computer there, and the page can say why.
    const cafe = { ...answer, gateways: [{ alias: 'Wi-Fi', mac: '00:1c:42:aa:bb:cc' }] };
    expect(await searchGround([office], 'win32', async () => cafe, table)).toEqual({ addresses: [{ name: 'Ethernet', address: '10.4.7.9', bits: 16 }], leftOut: true });
    expect(await searchGround([{ net: '192.168.7.0/24', gateway: 'a4:91:b1:00:0c:01' }], 'win32', async () => seen, table)).toMatchObject({ leftOut: true });
    expect(await searchGround([], 'win32', async () => seen, table)).toMatchObject({ leftOut: true });
    // While the router can't be seen, or Windows can't be asked for it, the range is enough for a search: a search only asks.
    expect(await searchGround([office], 'win32', async () => ({ ...answer, gateways: [{ alias: 'Wi-Fi', mac: null }] }), table)).toMatchObject({ leftOut: false });
    expect(await searchGround([office], 'win32', async () => answer, table)).toMatchObject({ leftOut: false });
    expect(await searchGround([{ net: '192.168.7.0/24', gateway: null }], 'win32', async () => answer, table)).toMatchObject({ leftOut: true });
    // The card of a program for far connections is never searched, whatever is remembered.
    expect((await searchAddresses('win32', async () => seen, table, [{ net: '10.99.0.0/24', gateway: null }])).map((one) => one.address)).toEqual(['10.4.7.9']);
    // Nothing is left out where nothing is public, and nothing is known where Windows gives no answer.
    expect(await searchGround([], 'win32', async () => ({ ...answer, networks: [{ alias: 'Wi-Fi', category: 1 }] }), table)).toMatchObject({ leftOut: false });
    expect(await searchGround([office], 'win32', async () => null, table)).toEqual({ addresses: [], leftOut: false });
    expect(await searchGround([office], 'linux', ask, table)).toMatchObject({ leftOut: false });
  });

  it('tells in which of its networks the main computer answers: on Windows, by the range and the router', async () => {
    const card = (address: string, bits: number) => ({ address, family: 'IPv4', cidr: `${address}/${bits}`, mac: '3c:22:fb:00:00:01', internal: false, netmask: '' });
    const table = { 'Wi-Fi': [card('192.168.1.77', 24)], Ethernet: [card('10.4.7.9', 16)] } as unknown as NetworkTable;
    const answer = { networks: [{ alias: 'Wi-Fi', category: 0 }, { alias: 'Ethernet', category: 1 }], gateways: [{ alias: 'Wi-Fi', mac: 'a4:91:b1:00:0c:01' }], rules: [], profiles: {}, firewallRead: false };
    const questions: unknown[] = [];
    const ask = async (question?: { firewall?: boolean }) => { questions.push(question); return answer; };
    expect(await networkOf('192.168.1.20', 'win32', ask, table)).toEqual({ net: '192.168.1.0/24', gateway: 'a4:91:b1:00:0c:01' });
    expect(questions).toEqual([{ firewall: false }]);
    // A network without a way out, as between two computers on one cable.
    expect(await networkOf('10.4.0.50', 'win32', ask, table)).toEqual({ net: '10.4.0.0/16', gateway: null });
    // Not in a network of this computer, a router that is not seen, no answer: not known. Other systems are never asked.
    expect(await networkOf('172.16.0.9', 'win32', ask, table)).toBeNull();
    expect(await networkOf('192.168.1.20', 'win32', async () => ({ ...answer, gateways: [{ alias: 'Wi-Fi', mac: null }] }), table)).toBeNull();
    expect(await networkOf('192.168.1.20', 'win32', async () => ({ ...answer, gateways: undefined }), table)).toBeNull();
    expect(await networkOf('192.168.1.20', 'win32', async () => null, table)).toBeNull();
    expect(await networkOf('192.168.1.20', 'win32', async () => { throw new Error('no PowerShell'); }, table)).toBeNull();
    questions.length = 0;
    expect(await networkOf('192.168.1.20', 'darwin', ask, table)).toBeNull();
    expect(questions).toEqual([]);
  });

  it('remembers the network in which the main computer answers, and searches there when it is gone', async () => {
    const clock = { now: 1_000_000 };
    const learned: Joined[] = [];
    const office: NetworkMark = { net: '192.168.1.0/24', gateway: 'a4:91:b1:00:0c:01' };
    let mark: NetworkMark | null = office;
    const hosts: string[] = [], remembered: (readonly NetworkMark[])[] = [], names: string[] = [];
    let ground: { addresses: { name: string; address: string; bits: number }[]; leftOut: boolean } = { addresses: [], leftOut: true };
    const finder = new Finder({
      joined, computer: 'RECEPTION', now: () => clock.now, learned: (now) => learned.push(now),
      networkOf: async (host) => { hosts.push(host); return mark; }, ownAddresses: (known) => { remembered.push(known); return ground; },
      resolve: async (name) => { names.push(name); return []; },
    });
    await finder.look();
    await vi.waitFor(() => { expect(finder.joined.seenIn).toEqual([office]); });
    expect(finder.state).toBe('here');
    expect(hosts).toEqual(['127.0.0.1']);
    // It is written into the file of this computer, with everything else that was learned.
    expect(learned.at(-1)).toMatchObject({ at: ['127.0.0.1', '192.168.1.20'], seenIn: [office] });
    // Asked when the main computer is found and then once an hour, not at every look.
    for (let i = 0; i < 12; i++) { clock.now += 5000; await finder.look(); }
    expect(hosts).toHaveLength(1);
    const written = learned.length;
    clock.now += 3600_000;
    await finder.look();
    await vi.waitFor(() => { expect(hosts).toHaveLength(2); });
    expect(learned).toHaveLength(written);
    // The office gets a new router: the newest network first, and not more than a computer ever needs.
    const others = Array.from({ length: MOST_REMEMBERED + 1 }, (_, i): NetworkMark => ({ net: '192.168.1.0/24', gateway: `f0:9f:c2:11:22:0${i}` }));
    for (const other of others) {
      mark = other;
      clock.now += 3600_000;
      await finder.look();
      await vi.waitFor(() => { expect(finder.joined.seenIn?.[0]).toEqual(other); });
    }
    expect(finder.joined.seenIn).toEqual(others.slice(1).reverse());
    // A moment in which it can't be told changes nothing, and is asked again in five minutes.
    mark = null;
    clock.now += 3600_000;
    const asked = hosts.length;
    await finder.look();
    await vi.waitFor(() => { expect(hosts).toHaveLength(asked + 1); });
    clock.now += 200_000;
    await finder.look();
    expect(hosts).toHaveLength(asked + 1);
    clock.now += 200_000;
    await finder.look();
    await vi.waitFor(() => { expect(hosts).toHaveLength(asked + 2); });
    expect(finder.joined.seenIn).toEqual(others.slice(1).reverse());
    finder.stop();

    // The main computer is gone. The search is told what is remembered, and the page is told when a public network is left out.
    const lost = new Finder({
      joined: { ...joined, at: ['192.168.77.77'], port: 4625, seenIn: [office] }, computer: 'RECEPTION', now: () => clock.now,
      ownAddresses: (known) => { remembered.push(known); return ground; }, resolve: async (name) => { names.push(name); return []; }, among: async () => ({ found: null, others: 0 }),
    });
    remembered.length = 0;
    await lost.look();
    expect(remembered).toEqual([[office]]);
    expect([lost.state, lost.leftOut]).toEqual(['away', true]);
    expect(names).toEqual([]);
    // In the network it answered in before, its name is asked for and the neighbours are searched, whatever Windows calls that network.
    ground = { addresses: [{ name: 'Wi-Fi', address: '192.168.1.77', bits: 24 }], leftOut: false };
    clock.now += 61_000;
    await lost.look();
    expect(lost.leftOut).toBe(false);
    expect(names).toEqual(['FRONT-DESK', 'FRONT-DESK.local']);
    lost.stop();
  }, 30_000);

  it('finds it among its neighbours after some seconds, and is not fooled by another computer there', async () => {
    const clock = { now: 1_000_000 };
    const options = { computer: 'RECEPTION', resolve: async () => [], now: () => clock.now, ownAddresses: () => [{ name: 'lo', address: '127.0.0.9', bits: 24 }] };
    const finder = new Finder({ ...options, joined: { ...joined, at: [] } });
    await finder.look();
    // Not at once: a search touches every address of the network.
    expect(finder.state).toBe('away');
    clock.now += 21_000;
    await finder.look();
    expect([finder.state, finder.place]).toEqual(['here', { host: '127.0.0.1', port }]);
    finder.stop();
    const fooled = new Finder({ ...options, joined: { ...joined, at: [], port: falsePort } });
    clock.now += 21_000;
    await fooled.look();
    clock.now += 21_000;
    await fooled.look();
    expect([fooled.state, fooled.place, fooled.otherAnswered]).toEqual(['away', null, true]);
    expect(asked).toBe(0);
    fooled.stop();
  }, 60_000);

  it('looks at many places at a time and stops at the right one', async () => {
    const places = [...Array.from({ length: 40 }, (_, i) => ({ host: `127.0.0.${i + 2}`, port: closed })), { host: '127.0.0.1', port: falsePort }, { host: '127.0.0.1', port }];
    expect(await firstRight(places, trustOnly(right.cert))).toEqual({ found: { host: '127.0.0.1', port }, others: 1 });
    expect(await firstRight([], trustOnly(right.cert))).toEqual({ found: null, others: 0 });
  }, 60_000);

  it('says after two missed looks that it is away, and comes back by itself', async () => {
    const changes: string[] = [];
    const own = await freePort();
    const moving = made(right.pem, () => own);
    await moving.open([INNER], own);
    const finder = new Finder({ joined: { ...joined, port: own }, computer: 'RECEPTION', changed: (state) => changes.push(state), ownAddresses: () => [], resolve: async () => [], every: 100 });
    await finder.start();
    await moving.close();
    await finder.look();
    // One missed look can be a busy moment.
    expect(finder.state).toBe('here');
    await finder.look();
    expect([finder.state, finder.place]).toEqual(['away', null]);
    await moving.open([INNER], own);
    await finder.look();
    expect(finder.state).toBe('here');
    expect(changes).toEqual(['here', 'away', 'here']);
    finder.stop();
    await moving.close();
  }, 30_000);
});
