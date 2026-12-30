import { timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer as createHttps, type Server as HttpsServer } from 'node:https';
import { createServer as createTcp, type Server as TcpServer, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { mayComeIn, plainAddress, type OwnAddress } from './addresses.js';

/** The first port of the office door, and how many after it are tried when another program has it. */
export const OFFICE_PORT = 4621;
export const OFFICE_PORTS = 11;
/** What a joined computer asks to learn whether the main computer is there, and where it is now. Answered by the door itself. */
export const HELLO_PATH = '/office/hello';
export const TEAM_HEADER = 'x-team';
export const COMPUTER_HEADER = 'x-computer';

/** Headers that only something between two computers adds. Nothing may stand between a joined computer and this one. */
const PROXY_HEADERS = ['forwarded', 'via', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'x-client-ip', 'x-cluster-client-ip', 'fastly-client-ip'];
export const throughProxy = (headers: IncomingMessage['headers']): boolean => PROXY_HEADERS.some((name) => name in headers) || Object.keys(headers).some((name) => name.startsWith('x-forwarded-'));

/**
 * How long the door waits, and how many connections it holds. A computer of the team shows the id of the team with its
 * first request, a moment after it connected. Until then a connection counts as a stranger's, and strangers get little room:
 * when it is used up, the oldest of them goes. So silence, from however many addresses, can't keep the team out.
 */
export interface DoorLimits {
  /** Milliseconds for the greeting of TLS, for the headers of a request, and for a whole request. */
  readonly greeting: number;
  readonly headers: number;
  readonly request: number;
  /** How often connections that are over their time are looked for. */
  readonly check: number;
  /** Connections in all, and from one address. */
  readonly most: number;
  readonly mostFromOne: number;
  /** Of these, how many may be without the id of the team for longer than `moment` milliseconds. */
  readonly few: number;
  readonly fewFromOne: number;
  readonly moment: number;
}
export const DOOR_LIMITS: DoorLimits = { greeting: 10_000, headers: 20_000, request: 300_000, check: 5000, most: 500, mostFromOne: 50, few: 100, fewFromOne: 10, moment: 3000 };

/** The sockets of requests that came through the office door. */
const fromOffice = new WeakSet<Duplex>();
/** Did this request come from another computer, through the office door (and not from this computer itself)? */
export const throughOffice = (request: { readonly socket: Duplex | null }): boolean => request.socket !== null && fromOffice.has(request.socket);
/** The door says so for each connection that came through it. */
export const cameThroughOffice = (socket: Duplex): void => { fromOffice.add(socket); };

function sameText(a: string, b: string): boolean {
  const [one, two] = [Buffer.from(a), Buffer.from(b)];
  return one.length === two.length && timingSafeEqual(one, two);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', connection: 'close' });
  res.end(text);
}

export interface DoorOptions {
  /** SECRET: the key and the certificate of this main computer. */
  readonly pem: string;
  /** The random id of the team. A request without it gets nothing, so a stranger in the network can't even try a password. */
  readonly teamId: string;
  /** The program behind the door: the same one that answers on this computer itself. */
  readonly handle: (req: IncomingMessage, res: ServerResponse) => void;
  /** What a joined computer is told at each look: never anything that needs a sign-in. */
  readonly hello: () => unknown;
  /** A computer of the team came through. */
  readonly seen?: (address: string, name: string) => void;
  /** Who may connect at all: without it, only the network of the address that was connected to. A test gives its own rule, because it opens the door on this computer's inner address, where no network is. */
  readonly lets?: typeof mayComeIn;
  readonly limits?: Partial<DoorLimits>;
}

/** The two ends of a connection name it: the socket that came in and the encrypted one inside it are different objects. */
const keyOf = (socket: { readonly remoteAddress?: string | undefined; readonly remotePort?: number | undefined }): string => `${plainAddress(socket.remoteAddress)} ${socket.remotePort ?? 0}`;

/**
 * The second door of the main computer: TLS 1.3 on its addresses in private networks. One listener for each allowed
 * address, never one for all addresses, and each lets in only its own network. Behind them one TLS server that never
 * listens itself. A stranger is dropped before the first byte of TLS.
 */
export class OfficeDoor {
  readonly #options: DoorOptions;
  readonly #web: HttpsServer;
  #fronts: TcpServer[] = [];
  #addresses: readonly OwnAddress[] = [];
  #port: number | null = null;
  readonly #limits: DoorLimits;
  /** Every connection that is open, with where it came from. A socket that has ended no longer knows its other end. */
  readonly #open = new Map<Socket, { readonly from: string; readonly key: string }>();
  readonly #fromOne = new Map<string, number>();
  /** Connections that have not shown the id of the team yet, the oldest first, with the time they came. */
  readonly #strangers = new Map<Socket, { readonly from: string; readonly at: number }>();
  readonly #byKey = new Map<string, Socket>();
  #timed = false;

  constructor(options: DoorOptions) {
    this.#options = options;
    this.#limits = { ...DOOR_LIMITS, ...options.limits };
    const { greeting, headers, request, check } = this.#limits;
    this.#web = createHttps(
      { key: options.pem, cert: options.pem, minVersion: 'TLSv1.3', handshakeTimeout: greeting, headersTimeout: headers, requestTimeout: request, keepAliveTimeout: 72_000, connectionsCheckingInterval: check },
      (req, res) => this.#answer(req, res));
    this.#web.on('secureConnection', (socket) => cameThroughOffice(socket));
    this.#web.on('tlsClientError', (_error, socket) => socket.destroy());
    this.#web.on('clientError', (_error, socket) => socket.destroy());
  }

  /** The port the door is open on, or null. */
  get port(): number | null { return this.#port; }
  get addresses(): readonly OwnAddress[] { return this.#addresses; }
  get openConnections(): number { return this.#open.size; }
  /** How many of them have not shown the id of the team. */
  get strangers(): number { return this.#strangers.size; }

  #answer(req: IncomingMessage, res: ServerResponse): void {
    const { headers } = req;
    if (throughProxy(headers)) { sendJson(res, 403, { message: 'This program answers only to computers that reach it directly, in its own network.' }); return; }
    const team = headers[TEAM_HEADER];
    if (typeof team !== 'string' || !sameText(team, this.#options.teamId)) { sendJson(res, 404, { message: 'There is nothing at this address.' }); return; }
    // A computer of the team: its connection is no stranger's any more.
    const known = this.#byKey.get(keyOf(req.socket));
    if (known) this.#strangers.delete(known);
    // What only the program on this computer's own desktop may send counts for nothing from another computer.
    delete headers['x-desktop-token'];
    const name = String(headers[COMPUTER_HEADER] ?? '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 80);
    headers[COMPUTER_HEADER] = name;
    this.#options.seen?.(plainAddress(req.socket.remoteAddress), name);
    if (req.url === HELLO_PATH && req.method === 'GET') { sendJson(res, 200, this.#options.hello()); return; }
    this.#options.handle(req, res);
  }

  /** Takes a connection out of the count and ends it. The count is right at once, not only when the system has closed the socket. */
  #drop(socket: Socket): void {
    const kept = this.#open.get(socket);
    if (!kept) return;
    const { from, key } = kept;
    this.#open.delete(socket);
    this.#strangers.delete(socket);
    if (this.#byKey.get(key) === socket) this.#byKey.delete(key);
    const left = (this.#fromOne.get(from) ?? 1) - 1;
    if (left > 0) this.#fromOne.set(from, left); else this.#fromOne.delete(from);
    socket.destroy();
  }

  /** Makes room among the strangers, the oldest first. `from`: only those of this address. `whatever`: also one that has only just come. True: one went. */
  #oldestGoes(from: string | null, whatever: boolean): boolean {
    for (const [socket, stranger] of this.#strangers) {
      if (from !== null && stranger.from !== from) continue;
      if (!whatever && Date.now() - stranger.at < this.#limits.moment) return false;
      this.#drop(socket);
      return true;
    }
    return false;
  }

  #take(socket: Socket, addresses: readonly OwnAddress[]): void {
    const from = plainAddress(socket.remoteAddress);
    const { most, mostFromOne, few, fewFromOne } = this.#limits;
    if (!(this.#options.lets ?? mayComeIn)(socket.remoteAddress, socket.localAddress, addresses)) { socket.destroy(); return; }
    socket.on('error', () => undefined);
    const strangersFrom = (): number => { let count = 0; for (const one of this.#strangers.values()) if (one.from === from) count += 1; return count; };
    // Strangers who have been silent for more than a moment go when their small room is used up.
    while (strangersFrom() >= fewFromOne && this.#oldestGoes(from, false));
    while (this.#strangers.size >= few && this.#oldestGoes(null, false));
    // When the door is full, a stranger goes for the newcomer, however short it has been there. Computers of the team are never put out.
    if ((this.#fromOne.get(from) ?? 0) >= mostFromOne && !this.#oldestGoes(from, true)) { socket.destroy(); return; }
    if (this.#open.size >= most && !this.#oldestGoes(null, true)) { socket.destroy(); return; }
    const key = keyOf(socket);
    this.#open.set(socket, { from, key });
    this.#fromOne.set(from, (this.#fromOne.get(from) ?? 0) + 1);
    this.#strangers.set(socket, { from, at: Date.now() });
    this.#byKey.set(key, socket);
    socket.once('close', () => this.#drop(socket));
    this.#web.emit('connection', socket);
  }

  /**
   * Opens the door on these addresses, all with the same port: the wanted one, or the next that is free on every address.
   * Gives the port, or null when none of them could be had. Never an address that was not given.
   */
  async open(addresses: readonly OwnAddress[], wanted = OFFICE_PORT): Promise<number | null> {
    await this.close();
    if (addresses.length === 0) return null;
    // Node looks for connections that are over their time only in a server that listens, and tells itself so with this event.
    // This server never listens: the listeners in front of it hand it their connections. Without the event a connection
    // that has finished the greeting of TLS could stay silent for ever.
    if (!this.#timed) { this.#timed = true; this.#web.emit('listening'); }
    const ports = [wanted, ...Array.from({ length: OFFICE_PORTS }, (_, i) => OFFICE_PORT + i).filter((port) => port !== wanted)];
    for (const port of ports) {
      const fronts: TcpServer[] = [];
      let taken = false;
      for (const own of addresses) {
        const front = createTcp((socket) => this.#take(socket, addresses));
        const result = await new Promise<Error | null>((done) => {
          front.once('error', done);
          front.listen({ host: own.address, port, exclusive: true }, () => { front.off('error', done); done(null); });
        });
        if (result === null) { front.on('error', () => undefined); fronts.push(front); continue; }
        // An address that went away between the look and now is left out. A port in use is tried at the next number, for all addresses.
        if ((result as NodeJS.ErrnoException).code === 'EADDRINUSE' || (result as NodeJS.ErrnoException).code === 'EACCES') { taken = true; break; }
      }
      if (!taken && fronts.length > 0) {
        this.#fronts = fronts;
        this.#addresses = addresses.filter((own) => fronts.some((front) => (front.address() as { address: string } | null)?.address === own.address));
        this.#port = port;
        return port;
      }
      await Promise.all(fronts.map((front) => { const gone = once(front, 'close'); front.close(); return gone; }));
      if (!taken) return null;
    }
    return null;
  }

  /** Closes the door at once: nothing new comes in, and every connection that is open ends, also one with a request under way. */
  async close(): Promise<void> {
    const fronts = this.#fronts;
    this.#fronts = [];
    this.#addresses = [];
    this.#port = null;
    const gone = fronts.map((front) => once(front, 'close'));
    for (const front of fronts) front.close();
    for (const socket of [...this.#open.keys()]) this.#drop(socket);
    this.#fromOne.clear();
    this.#strangers.clear();
    this.#byKey.clear();
    // Ends the looking for connections that are over their time. The server itself never listened, so nothing else closes here.
    if (this.#timed) { this.#timed = false; this.#web.close(); }
    await Promise.all(gone);
  }
}
