import { execFile } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { readFile } from 'node:fs/promises';
import { isIPv4 } from 'node:net';
import { inNetworkOf, rangeOf, type OwnAddress } from './addresses.js';
import { hardwareAddress, type WindowsAnswer } from './windows.js';

/**
 * What tells one network from another, as far as a program can see without special rights: its range of addresses, and the
 * hardware address of its router. The range alone says little: 192.168.1.x is in every second home, office and café.
 * `gateway` null: this network has no router: nothing leads out of it.
 */
export interface NetworkMark { readonly net: string; readonly gateway: string | null }

export const sameNetwork = (a: NetworkMark, b: NetworkMark): boolean => a.net === b.net && a.gateway === b.gateway;

/**
 * The hardware address of the router, by the name of the network card. Null: the card has a router, but its hardware
 * address can't be seen at this moment. A card that is missing has no router.
 */
export type Routers = ReadonlyMap<string, string | null>;

/**
 * The mark of the network that one address of this computer is in. Null: it can't be told now, because the system could
 * not be asked for its routers (`routers` null) or the router of this card can't be seen. Such a moment says nothing about
 * the network: it is never taken for a network without a router.
 */
export function markOf(own: OwnAddress, routers: Routers | null): NetworkMark | null {
  if (routers === null) return null;
  const router = routers.get(own.name);
  return router === null ? null : { net: rangeOf(own), gateway: router ?? null };
}

/** What Windows told about its routers, with its other answers. Null: it could not be asked for them. */
export function routersByWindows(answer: WindowsAnswer): Routers | null {
  if (answer.gateways === undefined) return null;
  const found = new Map<string, string | null>();
  // A card with two ways out: the first router that is seen counts.
  for (const { alias, mac } of answer.gateways) if (found.get(alias) == null) found.set(alias, mac);
  return found;
}

const fromHex = (hex: string): string => (hex.match(/../g) ?? []).reverse().map((pair) => Number.parseInt(pair, 16)).join('.');

/** Linux, `/proc/net/route`: the address of the router for each card that has a way out. */
export function routesOfLinux(table: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of table.split('\n').slice(1)) {
    const [card, to, router, , , , , mask] = line.trim().split(/\s+/);
    if (card && to === '00000000' && mask === '00000000' && router && /^[0-9a-f]{8}$/i.test(router) && router !== '00000000' && !found.has(card)) found.set(card, fromHex(router));
  }
  return found;
}

/** Linux, `/proc/net/arp`: the hardware address of each neighbour the system has talked to. */
export function neighboursOfLinux(table: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of table.split('\n').slice(1)) {
    const [address, , , hardware] = line.trim().split(/\s+/);
    const read = hardware === undefined ? null : hardwareAddress(hardware);
    if (address && isIPv4(address) && read) found.set(address, read);
  }
  return found;
}

/** A Mac, `netstat -rn -f inet`: the address of the router for each card that has a way out. */
export function routesOfMac(printed: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of printed.split('\n')) {
    const [to, router, , card] = line.trim().split(/\s+/);
    if (to === 'default' && router && isIPv4(router) && card && !found.has(card)) found.set(card, router);
  }
  return found;
}

/** A Mac, `arp -an`: the hardware address of each neighbour the system has talked to. A Mac leaves out leading zeros. */
export function neighboursOfMac(printed: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of printed.split('\n')) {
    const [, address, hardware] = /\((\d+\.\d+\.\d+\.\d+)\) at ([0-9a-f:]+)/i.exec(line) ?? [];
    const read = hardware === undefined ? null : hardwareAddress(hardware);
    if (address && read) found.set(address, read);
  }
  return found;
}

/** What the reading needs from the system. A test gives its own. */
export interface NetworkTools {
  readonly platform: NodeJS.Platform;
  readonly read: (file: string) => Promise<string>;
  readonly run: (file: string, words: readonly string[]) => Promise<string>;
  /** Makes the system look for the hardware address of a neighbour: it has to, to send it anything. */
  readonly poke: (address: string) => Promise<void>;
  readonly wait: (ms: number) => Promise<void>;
}

const run = (file: string, words: readonly string[]): Promise<string> => new Promise((done, failed) => {
  execFile(file, [...words], { timeout: 5000, windowsHide: true }, (error, stdout) => { if (error) failed(error); else done(String(stdout)); });
});

/** One byte to the port that throws everything away. Nothing comes back, and nothing is waited for. */
const poke = (address: string): Promise<void> => new Promise((done) => {
  const socket = createSocket('udp4');
  const end = (): void => { try { socket.close(); } catch { /* closed already */ } done(); };
  socket.once('error', end);
  socket.send(Buffer.alloc(1), 9, address, end);
});

const TOOLS: NetworkTools = { platform: process.platform, read: (file) => readFile(file, 'utf8'), run, poke, wait: (ms) => new Promise((done) => { setTimeout(done, ms); }) };

/**
 * Asks a Mac or a Linux computer for the routers of its networks, with the tools every account may use. Null: this is a
 * system that can't be asked this way, or the asking failed. Windows tells it with its other answers (`windows.ts`).
 */
export async function routersOf(own: readonly OwnAddress[], tools: Partial<NetworkTools> = {}): Promise<Routers | null> {
  const { platform, read, run: tool, poke: reach, wait } = { ...TOOLS, ...tools };
  if (platform !== 'darwin' && platform !== 'linux') return null;
  try {
    const routes = platform === 'darwin' ? routesOfMac(await tool('/usr/sbin/netstat', ['-rn', '-f', 'inet'])) : routesOfLinux(await read('/proc/net/route'));
    const neighbours = async (): Promise<Map<string, string>> => (platform === 'darwin' ? neighboursOfMac(await tool('/usr/sbin/arp', ['-an'])) : neighboursOfLinux(await read('/proc/net/arp')));
    // Only a router in the network of the card itself: nothing is ever sent beyond it.
    const wanted = own.flatMap((one) => { const router = routes.get(one.name); return router === undefined || !inNetworkOf(router, one) ? [] : [{ name: one.name, router }]; });
    let known = await neighbours();
    // A router that was not talked to for a while is forgotten by the system. One small packet makes it look again.
    for (let attempt = 0; attempt < 3 && wanted.some(({ router }) => !known.has(router)); attempt++) {
      await Promise.all(wanted.filter(({ router }) => !known.has(router)).map(({ router }) => reach(router).catch(() => undefined)));
      await wait(250);
      known = await neighbours();
    }
    return new Map(wanted.map(({ name, router }) => [name, known.get(router) ?? null] as const));
  } catch {
    return null;
  }
}
