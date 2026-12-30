import { timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { Agent, request as httpsRequest } from 'node:https';
import { hostname } from 'node:os';
import type { TLSSocket } from 'node:tls';
import { VERSION } from '../version.js';
import { officeAddresses } from './addresses.js';
import { COMPUTER_HEADER, TEAM_HEADER, throughProxy } from './door.js';
import { Finder, MOST_REMEMBERED, type FinderOptions, type Joined } from './look.js';
import { fromText, toText } from './text.js';

/** The port in the addresses that the main computer's program answers to. */
const PAGE_PORT = 4620;

export interface JoinSettings {
  readonly port: number;
  /** The file that says which main computer this program has joined. SECRET in so far as it holds the id of the team. */
  readonly joinedFile: string;
  /** SECRET: what the desktop program sends to stop this door. */
  readonly desktopToken: string | null;
  /** How an AI program on THIS computer starts its connection. */
  readonly aiCommand: { readonly node: string; readonly script: string } | null;
}

type Env = Readonly<Record<string, string | undefined>>;

/** The settings of a program that has joined a team: it has no database, so it is told none. */
export function joinSettingsFrom(env: Env): JoinSettings {
  const text = (name: string): string | null => env[name]?.trim() || null;
  const wrong: string[] = [];
  const port = Number(text('PORT') ?? PAGE_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) wrong.push('PORT');
  const joinedFile = text('JOINED_FILE');
  if (!joinedFile) wrong.push('JOINED_FILE');
  if (wrong.length > 0) throw new Error(`These settings are missing or not usable: ${wrong.join(', ')}.`);
  const [node, script] = [text('MCP_NODE'), text('MCP_SCRIPT')];
  return { port, joinedFile: joinedFile!, desktopToken: text('DESKTOP_TOKEN'), aiCommand: node && script ? { node, script } : null };
}

/** Reads the file of a joined program. Null: there is none that can be used. */
export function readJoined(file: string): Joined | null {
  try {
    const { v, id, cert, at, name, port, program, seenIn } = JSON.parse(readFileSync(file, 'utf8')) as Joined;
    // The way round through the text keeps one set of rules for a pasted text and for this file.
    const read = fromText(toText({ v, id, cert, at, name, port, program }));
    if (!('connection' in read)) return null;
    // What only this file holds: the networks of this computer in which the main computer answered.
    const marks = (Array.isArray(seenIn) ? seenIn : []).filter((one) => typeof one?.net === 'string' && /^[0-9./]{9,18}$/.test(one.net) && (one.gateway === null || (typeof one.gateway === 'string' && /^[0-9a-f:]{17}$/.test(one.gateway)))).map(({ net, gateway }) => ({ net, gateway })).slice(0, MOST_REMEMBERED);
    return { ...read.connection, ...(marks.length > 0 && { seenIn: marks }) };
  } catch {
    return null;
  }
}

/** Written whole or not at all, and only for the person's own account. */
export function writeJoined(file: string, { v, id, cert, at, name, port, program, seenIn }: Joined): void {
  const part = `${file}.part`;
  writeFileSync(part, `${JSON.stringify({ v, id, cert, at, name, port, program, ...(seenIn !== undefined && seenIn.length > 0 && { seenIn: seenIn.map(({ net, gateway }) => ({ net, gateway })) }) }, null, 1)}\n`, { mode: 0o600 });
  try { chmodSync(part, 0o600); } catch { /* a system without such rights */ }
  renameSync(part, file);
}

/** Headers that belong to one connection and not to the request. */
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'expect']);
/** What this door sets itself, or what only counts on the computer it was sent on. */
const NOT_PASSED_ON = new Set(['host', 'origin', 'x-desktop-token', TEAM_HEADER, COMPUTER_HEADER]);

function sameText(a: string, b: string): boolean {
  const [one, two] = [Buffer.from(a), Buffer.from(b)];
  return one.length === two.length && timingSafeEqual(one, two);
}

const SAFE = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY', 'cache-control': 'no-store' } as const;

function sendJson(res: ServerResponse, status: number, body: unknown, more: Record<string, string> = {}): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { ...SAFE, 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), 'content-security-policy': "default-src 'none'; frame-ancestors 'none'; sandbox", ...more });
  res.end(text);
}

const plain = (text: string): string => text.replace(/[&<>"]/g, (sign) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[sign]!);

export const NEW_TEXT_WORDS = 'If its address has changed, ask your admin for a new text: File, "New text from the admin…".';
export const PUBLIC_NETWORK_WORDS = "Windows calls the network of this computer public, so Sales Suite doesn't search it for the main computer. If this is your office network: Windows Settings, Network & internet, your connection, Private network.";

/**
 * The sentences for a main computer that doesn't answer. Off, asleep and closed can't be told apart from here.
 * `leftOut`: a network of this computer is not searched, because Windows calls it public and the main computer never answered in it.
 */
export function awayWords(name: string, awayFor: number, otherAnswered: boolean, platform: NodeJS.Platform = process.platform, connected = true, leftOut = false): { readonly title: string; readonly lines: readonly string[] } {
  // Without a network of its own this computer can't know anything about the other one.
  if (!connected) return { title: "This computer isn't connected to a network.", lines: [`So it can't reach the main computer ${name}. This page goes on by itself as soon as the network is back.`] };
  return {
    title: `The main computer ${name} doesn't answer.`,
    lines: [
      "It is off or asleep, or Sales Suite isn't open there. This page goes on by itself as soon as it is back.",
      ...(awayFor >= 120_000 ? ['Is it on, with Sales Suite open? Then look there under Settings, Office, whether others can reach it. Both computers have to be in the same network.'] : []),
      ...(leftOut ? [PUBLIC_NETWORK_WORDS] : []),
      ...(awayFor >= 600_000 ? ['If your team has moved to a new main computer or to a server, your admin tells you. For a new main computer you get a new text: choose File, Leave the team, then File, Join a team. A server you open in your browser.'] : []),
      ...(leftOut || awayFor >= 600_000 ? [NEW_TEXT_WORDS] : []),
      ...(otherAnswered ? ['Something answers at its last address, but it is not the main computer of your team. A security program that looks into connections can do that.'] : []),
      ...(platform === 'darwin' ? ['On this Mac also look at System Settings, Privacy & Security, Local Network: Sales Suite has to be on.'] : []),
    ],
  };
}

/** The page of the door itself, for when the main computer, which has all other pages, is away. It asks again by itself. */
export function awayPage(name: string, awayFor: number, otherAnswered: boolean, platform: NodeJS.Platform = process.platform, connected = true, leftOut = false): string {
  const { title, lines } = awayWords(name, awayFor, otherAnswered, platform, connected, leftOut);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="5"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sales Suite</title>
<style>html,body{height:100%;margin:0}body{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:0 24px;box-sizing:border-box;font:15px/1.5 "Segoe UI",system-ui,sans-serif;color:#181818;background:#fff;text-align:center}h1{font-size:20px;font-weight:600;margin:0}p{margin:0;max-width:520px;color:#444}</style>
</head><body><h1 role="status">${plain(title)}</h1>${lines.map((line) => `<p>${plain(line)}</p>`).join('')}</body></html>`;
}

/** The address as the page wrote it, without what follows the question mark, in small letters and with `%61` read as `a`. An address that can't be read counts as one of the program's own. */
function pathOf(url: string): string {
  const path = url.split('?')[0]!;
  try { return decodeURIComponent(path).toLowerCase().replace(/\/{2,}/g, '/'); } catch { return '/api/'; }
}

export interface JoinDoorOptions extends JoinSettings {
  readonly joined: Joined;
  readonly log?: (line: Readonly<Record<string, unknown>>) => void;
  /** What `POST /api/shutdown` with the right token does. */
  readonly stop?: () => void;
  readonly computer?: string;
  readonly finder?: Partial<FinderOptions>;
  /** Is this computer in a network at all? Asked when the main computer doesn't answer. */
  readonly connected?: () => boolean;
}

export interface JoinDoor {
  readonly server: Server;
  readonly finder: Finder;
  /** Opens the door on this computer's own address, and nowhere else. */
  listen(): Promise<void>;
  close(): Promise<void>;
}

/**
 * The small door of a program that joined a team: plain http on this computer only, at the same address as a program
 * that works alone. It passes every request on to the main computer over TLS 1.3 and believes exactly one certificate.
 * It adds no rights: the main computer asks everybody to sign in.
 */
export function createJoinDoor(options: JoinDoorOptions): JoinDoor {
  const { port, desktopToken, aiCommand, log = () => undefined } = options;
  const computer = (options.computer ?? hostname()).replace(/[^\x20-\x7e]/g, '').trim().slice(0, 80) || 'A computer';
  const hosts: ReadonlySet<string> = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const origins: ReadonlySet<string> = new Set([...hosts].map((host) => `http://${host}`));
  let agent: Agent;
  const finder = new Finder({
    joined: options.joined, computer, ...options.finder,
    learned: (joined) => { try { writeJoined(options.joinedFile, joined); } catch { /* it is learned again at the next look */ } },
    changed: (state) => {
      log({ message: state === 'here' ? 'The main computer answers' : 'The main computer does not answer' });
      // Connections to a computer that fell asleep hang for minutes: they are given up, and new ones are made when it is back.
      if (state === 'away') { agent.destroy(); agent = newAgent(); }
    },
  });
  function newAgent(): Agent {
    // Fewer than the main computer lets in from one address, so that the look every few seconds always finds room.
    // The one certificate that is believed belongs to the agent itself: Node keeps a connection for the next request only
    // when every request through the agent checks the other side in the same way.
    return new Agent({ keepAlive: true, maxSockets: 40, maxCachedSessions: 0, ...finder.trust });
  }
  agent = newAgent();

  const away = (req: IncomingMessage, res: ServerResponse, isApi: boolean): void => {
    const name = finder.joined.name;
    if (isApi) {
      const message = `${name} does not answer. It may be switched off or asleep.`;
      sendJson(res, 503, { message, error: message }, { 'retry-after': '5' });
    } else {
      const page = awayPage(name, finder.awayFor, finder.otherAnswered, process.platform, (options.connected ?? (() => officeAddresses().length > 0))(), finder.leftOut);
      res.writeHead(503, { ...SAFE, 'content-type': 'text/html; charset=utf-8', 'content-length': Buffer.byteLength(page), 'retry-after': '5', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" });
      res.end(req.method === 'HEAD' ? undefined : page);
    }
  };

  function passOn(req: IncomingMessage, res: ServerResponse, isApi: boolean, secondTry = false): void {
    const place = finder.place;
    if (!place) { req.resume(); away(req, res, isApi); return; }
    const headers: string[] = ['Host', `127.0.0.1:${PAGE_PORT}`, TEAM_HEADER, finder.joined.id, COMPUTER_HEADER, computer];
    if (req.headers.origin !== undefined) headers.push('Origin', `http://127.0.0.1:${PAGE_PORT}`);
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i]!.toLowerCase();
      if (!HOP.has(name) && !NOT_PASSED_ON.has(name)) headers.push(req.rawHeaders[i]!, req.rawHeaders[i + 1]!);
    }
    if (req.headers['transfer-encoding']) headers.push('Transfer-Encoding', 'chunked');
    // What is believed comes from the agent, for every connection it makes.
    const out = httpsRequest({ ...place, agent, method: req.method, path: req.url, headers, setHost: false });
    // Silence while connecting is a computer that is off; silence after that can be long work on the main computer.
    const connecting = setTimeout(() => out.destroy(Object.assign(new Error('The main computer did not answer in time.'), { code: 'CONNECT_TIMEOUT' })), 4000);
    out.once('socket', (socket) => {
      const secure = socket as TLSSocket;
      if (!secure.connecting && secure.authorized) clearTimeout(connecting);
      else secure.once('secureConnect', () => clearTimeout(connecting));
    });
    out.once('response', (back) => {
      clearTimeout(connecting);
      const answer: string[] = [];
      for (let i = 0; i < back.rawHeaders.length; i += 2) if (!HOP.has(back.rawHeaders[i]!.toLowerCase())) answer.push(back.rawHeaders[i]!, back.rawHeaders[i + 1]!);
      res.writeHead(back.statusCode ?? 502, answer);
      back.pipe(res);
      // An answer that breaks off is not shown as a whole one: the page's connection breaks off too.
      back.once('aborted', () => res.destroy());
      back.once('error', () => res.destroy());
    });
    out.once('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(connecting);
      if (res.headersSent) { res.destroy(); return; }
      // A kept connection can be closed by the other side at the very moment it is used again. Only a request that changes nothing is sent twice.
      if (!secondTry && error.code === 'ECONNRESET' && (out as { reusedSocket?: boolean }).reusedSocket && (req.method === 'GET' || req.method === 'HEAD')) { passOn(req, res, isApi, true); return; }
      finder.missed();
      req.resume();
      away(req, res, isApi);
    });
    res.once('close', () => { if (!res.writableFinished) out.destroy(); });
    req.pipe(out);
  }

  const server = createServer({ headersTimeout: 20_000, requestTimeout: 0, keepAliveTimeout: 72_000 }, (req, res) => {
    const path = pathOf(req.url ?? '/'), isApi = path.startsWith('/api/');
    const origin = req.headers.origin, site = String(req.headers['sec-fetch-site'] ?? '');
    // Another website could point its own name at this computer, or send requests here from a page the person has open.
    if (!hosts.has(String(req.headers.host ?? '').toLowerCase()) || (origin !== undefined && !origins.has(origin.toLowerCase())) || ((site === 'cross-site' || site === 'same-site') && isApi)) {
      req.resume();
      sendJson(res, 403, { message: `This program only answers at http://127.0.0.1:${port} and http://localhost:${port}.` });
      return;
    }
    // Something that passes requests on to this door, such as a tunnel, would open the team to wherever it listens.
    if (throughProxy(req.headers)) { req.resume(); sendJson(res, 403, { message: 'This program answers only to this computer itself.' }); return; }
    if (req.url === '/api/health' && req.method === 'GET') {
      const main = finder.hello;
      sendJson(res, 200, { ok: true, app: 'sales-suite', version: VERSION, busy: false, busyText: null, joined: true, main: finder.state, mainName: finder.joined.name, mainVersion: main?.version ?? null });
      return;
    }
    if (req.url === '/api/shutdown') {
      req.resume();
      if (req.method !== 'POST' || !desktopToken || !sameText(String(req.headers['x-desktop-token'] ?? ''), desktopToken)) { sendJson(res, 403, { message: 'Only the program on the desktop can stop this server.' }); return; }
      if (options.stop) res.once('finish', options.stop);
      sendJson(res, 202, { ok: true });
      return;
    }
    // The paths of the AI connection are those of this computer, not of the main computer.
    if (req.url === '/api/this-computer' && req.method === 'GET') { sendJson(res, 200, { ai: aiCommand, joined: true, mainName: finder.joined.name }); return; }
    // At the start the first look may still be on its way: a moment's patience instead of a page that says "doesn't answer".
    if (finder.place === null && !finder.looked) { void Promise.race([finder.look(), new Promise((done) => { setTimeout(done, 3000).unref(); })]).then(() => passOn(req, res, isApi)); return; }
    passOn(req, res, isApi);
  });
  server.on('clientError', (_error, socket) => socket.destroy());

  return {
    server, finder,
    async listen() {
      server.listen({ host: '127.0.0.1', port, exclusive: true });
      await once(server, 'listening');
      await finder.start();
    },
    async close() {
      finder.stop();
      const gone = once(server, 'close');
      server.close();
      server.closeAllConnections();
      agent.destroy();
      await gone;
    },
  };
}

type Log = (line: Readonly<Record<string, unknown>>) => void;

/** `node server.mjs join`: the whole program of a computer that joined a team. */
export async function startJoin(settings: JoinSettings, log: Log, stopAll: () => void): Promise<{ stop(): Promise<void> }> {
  log({ message: 'Starting as a computer that joined a team', version: VERSION });
  const joined = readJoined(settings.joinedFile);
  if (!joined) throw new Error('These settings are missing or not usable: JOINED_FILE.');
  const door = createJoinDoor({ ...settings, joined, log, stop: stopAll });
  await door.listen();
  log({ message: 'Listening', host: '127.0.0.1', port: settings.port, main: door.finder.state });
  return { stop: () => door.close() };
}
