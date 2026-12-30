import { X509Certificate } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIPv4 } from 'node:net';
import { connect } from 'node:tls';
import { inNetworkOf, isPrivate, nearestFirst, neighbours, officeAddresses, rangeOf, type NetworkTable, type OwnAddress } from './addresses.js';
import { COMPUTER_HEADER, HELLO_PATH, OFFICE_PORT, OFFICE_PORTS, TEAM_HEADER } from './door.js';
import { markOf, routersByWindows, sameNetwork, type NetworkMark } from './network.js';
import { pemOf, type Connection } from './text.js';
import { allowedByWindows, askWindows } from './windows.js';

/**
 * The main computer as a joined program knows it: what the text for joining held, and where it was seen last. `seenIn`:
 * the networks of this computer in which the main computer has answered, the last one first.
 */
export type Joined = Omit<Connection, 'once'> & { readonly seenIn?: readonly NetworkMark[] };

/** How many networks a joined computer remembers the main computer in. */
export const MOST_REMEMBERED = 4;

export interface Place { readonly host: string; readonly port: number }

/** What the main computer says about itself at each look. */
export interface Hello {
  readonly version: string;
  readonly name: string;
  readonly at: readonly string[];
  readonly port: number;
}

/**
 * What every connection to the main computer is made with: TLS 1.3, and exactly one certificate is believed. No name of a
 * server is sent in the greeting: whoever sits at an address that is tried learns nothing about what was looked for.
 */
export interface Trust {
  readonly ca: string;
  readonly minVersion: 'TLSv1.3';
  readonly rejectUnauthorized: true;
  readonly checkServerIdentity: (name: string, cert: { readonly fingerprint256: string }) => Error | undefined;
}

/**
 * Only the computer that has the key of this certificate is believed, whatever the computer's own list of trusted
 * certificates says. `rejectUnauthorized` stays true: with false, Node would not even ask `checkServerIdentity`.
 */
export function trustOnly(cert: string): Trust {
  const ca = pemOf(cert), wanted = new X509Certificate(ca).fingerprint256;
  return { ca, minVersion: 'TLSv1.3', rejectUnauthorized: true, checkServerIdentity: (_name, shown) => (shown.fingerprint256 === wanted ? undefined : new Error('Another computer answered.')) };
}

/** A place a joined program may look at: this computer itself or a private network. Never anything in the internet. */
export const mayLookAt = (address: string): boolean => isIPv4(address) && (isPrivate(address) || address.startsWith('127.'));

export type Greeting = 'right' | 'other' | 'silent';

/** Is the right computer at this place? Nothing is sent but the greeting of TLS. `other`: somebody answered who can't prove to be it. */
export function greet({ host, port }: Place, trust: Trust, limit = 1500): Promise<Greeting> {
  return new Promise((done) => {
    const socket = connect({ host, port, ...trust });
    const end = (what: Greeting): void => { clearTimeout(timer); socket.destroy(); done(what); };
    const timer = setTimeout(end, limit, 'silent');
    socket.once('secureConnect', () => end('right'));
    socket.once('error', (error: NodeJS.ErrnoException) => end(/CERT|SELF_SIGNED|Another computer|ALTNAME|UNABLE_TO_VERIFY/i.test(`${error.code ?? ''} ${error.message}`) ? 'other' : 'silent'));
  });
}

const isHello = (value: unknown): value is Hello => {
  const { version, name, at, port } = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return typeof version === 'string' && typeof name === 'string' && Array.isArray(at) && at.every((one) => typeof one === 'string' && isIPv4(one)) && typeof port === 'number';
};

/** Asks the main computer whether it is there, on a connection of its own, so that a hanging older one can't hide the answer. */
export function sayHello(place: Place, trust: Trust, teamId: string, computer: string, limit = 4000): Promise<Hello | Greeting> {
  return new Promise((done) => {
    let over = false;
    const end = (what: Hello | Greeting): void => { if (over) return; over = true; clearTimeout(timer); asked.destroy(); done(what); };
    const asked = request({ ...place, ...trust, agent: false, method: 'GET', path: HELLO_PATH, setHost: false, headers: { host: '127.0.0.1', [TEAM_HEADER]: teamId, [COMPUTER_HEADER]: computer, connection: 'close' } }, (answer) => {
      const parts: Buffer[] = [];
      let size = 0;
      answer.on('data', (part: Buffer) => { size += part.length; if (size > 100_000) end('other'); else parts.push(part); });
      answer.on('end', () => {
        let said: unknown = null;
        try { said = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { /* not this program */ }
        end(answer.statusCode === 200 && isHello(said) ? { version: said.version, name: said.name, at: said.at.filter(mayLookAt).slice(0, 16), port: said.port } : 'other');
      });
      answer.on('error', () => end('silent'));
    });
    const timer = setTimeout(end, limit, 'silent');
    asked.on('error', (error: NodeJS.ErrnoException) => end(/CERT|SELF_SIGNED|Another computer|ALTNAME|UNABLE_TO_VERIFY/i.test(`${error.code ?? ''} ${error.message}`) ? 'other' : 'silent'));
    asked.end();
  });
}

/** Looks at many places, some at a time, and gives the first where the right computer is. */
export async function firstRight(places: readonly Place[], trust: Trust, atOnce = 32, limit = 1500): Promise<{ readonly found: Place | null; readonly others: number }> {
  const left = [...places];
  let found: Place | null = null, others = 0;
  await Promise.all(Array.from({ length: Math.min(atOnce, left.length) }, async () => {
    for (let place; found === null && (place = left.shift());) {
      const what = await greet(place, trust, limit);
      if (what === 'right') found ??= place;
      else if (what === 'other') others += 1;
    }
  }));
  return { found, others };
}

export interface FinderOptions {
  readonly joined: Joined;
  /** This computer's name, told to the main computer for its list of computers. */
  readonly computer: string;
  /** The joined computer learned something new about the main computer: its addresses, its port or its name. */
  readonly learned?: (joined: Joined) => void;
  /** The state changed. `away`: connections that are still open hang and are given up. */
  readonly changed?: (state: 'here' | 'away') => void;
  /** Where this computer may search for the main computer, given the networks in which the main computer answered before. */
  readonly ownAddresses?: (remembered: readonly NetworkMark[]) => readonly OwnAddress[] | SearchGround | Promise<readonly OwnAddress[] | SearchGround>;
  /** The mark of this computer's network in which an address lies, where that decides about a search. Null: it doesn't, or it can't be told now. */
  readonly networkOf?: (host: string) => Promise<NetworkMark | null>;
  readonly resolve?: (name: string) => Promise<readonly string[]>;
  /** Looks at many places for the right computer. A test gives its own, so that nothing is sent. */
  readonly among?: typeof firstRight;
  readonly now?: () => number;
  /** Milliseconds between two looks. */
  readonly every?: number;
}

/** Where a joined computer may search for the main computer beyond its last places. */
export interface SearchGround {
  readonly addresses: readonly OwnAddress[];
  /** Windows calls a network of this computer public, and the main computer never answered in it: nothing is searched there. */
  readonly leftOut: boolean;
}

/**
 * The networks a joined computer may search in, and ask for the main computer's name in: its own private ones. On Windows
 * those that Windows calls private or the network of a firm, and the network in which the main computer answered before,
 * whatever Windows calls it: Windows takes a new network for public by itself, and nobody at a joined computer is told
 * to change that. In every other public network, such as a café, nobody is asked for the main computer.
 */
export async function searchGround(remembered: readonly NetworkMark[] = [], platform: NodeJS.Platform = process.platform, ask: typeof askWindows = askWindows, table?: NetworkTable): Promise<SearchGround> {
  if (platform !== 'win32') return { addresses: officeAddresses(table), leftOut: false };
  const answer = await ask({ firewall: false }).catch(() => null);
  if (!answer) return { addresses: [], leftOut: false };
  const own = officeAddresses(table, answer.cards);
  const { allowed, inPublic } = allowedByWindows(own, answer);
  const routers = routersByWindows(answer);
  // The same range behind the same router. While the router can't be seen, the range alone: a search only asks, it opens nothing.
  const known = inPublic.filter((one) => { const mark = markOf(one, routers); return remembered.some((kept) => (mark === null ? kept.net === rangeOf(one) : sameNetwork(kept, mark))); });
  return { addresses: own.filter((one) => allowed.includes(one) || known.includes(one)), leftOut: known.length < inPublic.length };
}

/** Only the addresses of `searchGround`. */
export async function searchAddresses(platform: NodeJS.Platform = process.platform, ask: typeof askWindows = askWindows, table?: NetworkTable, remembered: readonly NetworkMark[] = []): Promise<OwnAddress[]> {
  return [...(await searchGround(remembered, platform, ask, table)).addresses];
}

/**
 * The mark of the network of this computer in which an address lies: its range and its router. Only Windows is asked, the
 * one system on which the kind of a network decides about a search. Null: another system, or it can't be told now.
 */
export async function networkOf(host: string, platform: NodeJS.Platform = process.platform, ask: typeof askWindows = askWindows, table?: NetworkTable): Promise<NetworkMark | null> {
  if (platform !== 'win32') return null;
  const answer = await ask({ firewall: false }).catch(() => null);
  if (!answer) return null;
  const one = officeAddresses(table, answer.cards).find((own) => inNetworkOf(host, own));
  return one === undefined ? null : markOf(one, routersByWindows(answer));
}

/** The most addresses one search among the neighbours touches. */
export const MOST_SEARCHED = 254;

/**
 * The addresses of one search among the neighbours, the nearest first: around the places the main computer was seen at
 * last, then around this computer itself. Never more than `MOST_SEARCHED`, however many cards and networks there are.
 */
export function searchPlaces(own: readonly OwnAddress[], last: readonly string[]): string[] {
  const hosts: string[] = [];
  const seen = new Set<string>();
  const add = (list: readonly string[]): void => { for (const host of list) if (hosts.length < MOST_SEARCHED && !seen.has(host)) { seen.add(host); hosts.push(host); } };
  for (const one of own) for (const place of last) if (inNetworkOf(place, one)) add(nearestFirst(neighbours(one, place), place));
  for (const one of own) add(nearestFirst(neighbours(one), one.address));
  return hosts;
}

const resolveName = async (name: string): Promise<readonly string[]> => (await lookup(name, { all: true, family: 4 })).map((one) => one.address);
const portsFrom = (first: number): number[] => [first, ...Array.from({ length: OFFICE_PORTS }, (_, i) => OFFICE_PORT + i).filter((port) => port !== first)];

/**
 * Keeps track of where the main computer is. While it answers: a small question every few seconds. When it doesn't:
 * its last addresses, then its name, then the neighbours in this computer's own network. An answer proves nothing by
 * itself; only the certificate does.
 */
export class Finder {
  readonly #options: FinderOptions;
  readonly #trust: Trust;
  #joined: Joined;
  #place: Place | null = null;
  #state: 'here' | 'away' = 'away';
  #hello: Hello | null = null;
  #misses = 0;
  #awaySince: number | null = null;
  /** Somebody who is not the main computer answered: at its last places, and among the neighbours at the last search there. */
  #otherNear = false;
  #otherFar = false;
  #lastWide = 0;
  /** How many searches among the neighbours found nothing, since the main computer went away. */
  #wideRounds = 0;
  #own: { readonly at: number; readonly addresses: readonly OwnAddress[]; readonly leftOut: boolean } | null = null;
  /** When this computer last asked in which of its networks the main computer answers. */
  #markedAt: number | null = null;
  #marking = false;
  #timer: NodeJS.Timeout | null = null;
  #looking: Promise<void> | null = null;
  #stopped = false;
  #looked = false;

  constructor(options: FinderOptions) {
    this.#options = options;
    this.#joined = options.joined;
    this.#trust = trustOnly(options.joined.cert);
    this.#awaySince = this.#now();
  }

  #now(): number { return (this.#options.now ?? Date.now)(); }
  get trust(): Trust { return this.#trust; }
  get joined(): Joined { return this.#joined; }
  get state(): 'here' | 'away' { return this.#state; }
  /** Where requests go now. Null while the main computer is away. */
  get place(): Place | null { return this.#state === 'here' ? this.#place : null; }
  get hello(): Hello | null { return this.#hello; }
  /** Has the first look come to its end? */
  get looked(): boolean { return this.#looked; }
  /** For how long the main computer has been away, in milliseconds. */
  get awayFor(): number { return this.#awaySince === null ? 0 : this.#now() - this.#awaySince; }
  /** The main computer is away, and a network of this computer is not searched for it: Windows calls it public, and the main computer never answered there. */
  get leftOut(): boolean { return this.#state === 'away' && this.#own?.leftOut === true; }
  /** Something answers at a place of the main computer but can't prove to be it. */
  get otherAnswered(): boolean { return this.#state === 'away' && (this.#otherNear || this.#otherFar); }

  /** The first look is done before this comes back, so that the first page already knows. */
  async start(): Promise<void> {
    await this.look();
    const again = (): void => {
      if (this.#stopped) return;
      this.#timer = setTimeout(() => { void this.look().finally(again); }, this.#options.every ?? 5000);
      this.#timer.unref();
    };
    again();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
  }

  /** A request did not get through: look now instead of at the next turn. */
  missed(): void { if (!this.#stopped) void this.look(); }

  /** A text for joining that names the same main computer brings new addresses. */
  know(joined: Joined): void {
    this.#joined = { ...this.#joined, at: joined.at, port: joined.port, name: joined.name };
    this.missed();
  }

  look(): Promise<void> {
    this.#looking ??= this.#lookOnce().catch(() => undefined).finally(() => { this.#looked = true; this.#looking = null; });
    return this.#looking;
  }

  async #lookOnce(): Promise<void> {
    if (this.#place) {
      const said = await sayHello(this.#place, this.#trust, this.#joined.id, this.#options.computer);
      if (typeof said === 'object') { this.#here(this.#place, said); return; }
      this.#misses += 1;
      // One miss can be a busy moment. After the second the connections that are open are given up, and the search begins.
      if (this.#misses < 2 && this.#state === 'here') return;
      this.#away();
    }
    await this.#search();
  }

  #here(place: Place, hello: Hello): void {
    this.#place = place;
    this.#hello = hello;
    this.#misses = 0;
    this.#awaySince = null;
    this.#otherNear = false;
    this.#otherFar = false;
    const at = [...new Set([place.host, ...hello.at])].filter(mayLookAt).slice(0, 16);
    const { joined } = this;
    if (joined.port !== hello.port || joined.name !== hello.name || joined.program !== hello.version || joined.at.join() !== at.join()) {
      this.#joined = { ...joined, at, port: hello.port, name: hello.name.slice(0, 200) || joined.name, program: hello.version.slice(0, 40) };
      this.#options.learned?.(this.#joined);
    }
    if (this.#state !== 'here') { this.#state = 'here'; this.#options.changed?.('here'); }
    void this.#remember(place.host);
  }

  /**
   * Remembers in which of this computer's networks the main computer answers. There it is searched for when it is gone,
   * whatever the system calls that network. Asked when it is found and then once an hour: on Windows the asking takes a moment.
   */
  async #remember(host: string): Promise<void> {
    if (this.#marking || (this.#markedAt !== null && this.#now() - this.#markedAt < 3600_000)) return;
    this.#marking = true;
    try {
      this.#markedAt = this.#now();
      const mark = await (this.#options.networkOf ?? networkOf)(host).catch(() => null);
      // Not known at this moment: asked again in five minutes.
      if (mark === null) { this.#markedAt = this.#now() - 3300_000; return; }
      const seenIn = [mark, ...(this.#joined.seenIn ?? []).filter((one) => !sameNetwork(one, mark))].slice(0, MOST_REMEMBERED);
      if (JSON.stringify(seenIn) === JSON.stringify(this.#joined.seenIn ?? [])) return;
      this.#joined = { ...this.#joined, seenIn };
      this.#options.learned?.(this.#joined);
    } finally {
      this.#marking = false;
    }
  }

  #away(): void {
    this.#place = null;
    if (this.#state === 'away') return;
    this.#state = 'away';
    this.#awaySince = this.#now();
    this.#lastWide = 0;
    this.#wideRounds = 0;
    this.#markedAt = null;
    this.#options.changed?.('away');
  }

  async #try(places: readonly Place[], far = false): Promise<boolean> {
    const allowed = places.filter((place) => mayLookAt(place.host));
    const { found, others } = await (this.#options.among ?? firstRight)(allowed, this.#trust);
    if (others > 0 && far) this.#otherFar = true;
    else if (others > 0) this.#otherNear = true;
    if (!found) return false;
    const said = await sayHello(found, this.#trust, this.#joined.id, this.#options.computer);
    if (typeof said !== 'object') return false;
    this.#here(found, said);
    return true;
  }

  async #search(): Promise<void> {
    const { at, port, name } = this.#joined;
    this.#otherNear = false;
    // 1. Where it was last, on every port the door may have taken.
    if (await this.#try(at.map((host) => ({ host, port })))) return;
    if (await this.#try(at.flatMap((host) => portsFrom(port).slice(1).map((other) => ({ host, port: other }))))) return;
    // Beyond its last places it is only looked for in a network of the kind an office has, or in the one it answered in before. Asked once a minute at most: on Windows the asking takes a moment.
    if (this.#own === null || this.#now() - this.#own.at > 60_000) {
      const ground = await Promise.resolve((this.#options.ownAddresses ?? ((remembered) => searchGround(remembered)))(this.#joined.seenIn ?? [])).catch(() => []);
      this.#own = { at: this.#now(), ...('addresses' in ground ? ground : { addresses: ground, leftOut: false }) };
    }
    const own = this.#own.addresses;
    if (own.length === 0) return;
    // 2. By its name. The system asks the network in its own ways, so no firewall has a question.
    const named = new Set<string>();
    for (const one of name.endsWith('.local') || name.includes('.') ? [name] : [name, `${name}.local`]) {
      const asked = (this.#options.resolve ?? resolveName)(one).catch(() => []);
      // A system that finds no such name may take its time to say so.
      for (const address of await Promise.race([asked, new Promise<readonly string[]>((done) => { setTimeout(done, 3000, []).unref(); })])) if (mayLookAt(address)) named.add(address);
    }
    if (named.size > 0 && await this.#try([...named].map((host) => ({ host, port })))) return;
    // 3. The neighbours, after some seconds without it and then more and more seldom: a search touches every address of the network.
    const away = this.awayFor, sinceWide = this.#now() - this.#lastWide;
    if (away < 20_000 || sinceWide < (away > 600_000 ? 300_000 : 60_000)) return;
    this.#lastWide = this.#now();
    this.#otherFar = false;
    // The port it had last. A main computer can have a new address and a new port at once: after a search that found
    // nothing, one of the other ten ports is tried as well, each in its turn.
    const others = portsFrom(port).slice(1);
    const ports = this.#wideRounds === 0 ? [port] : [port, others[(this.#wideRounds - 1) % others.length]!];
    this.#wideRounds += 1;
    const hosts = searchPlaces(own, at);
    await this.#try(ports.flatMap((one) => hosts.map((host) => ({ host, port: one }))), true);
  }
}
