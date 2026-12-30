import { timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { API_BASE, type AiView } from '@sales-suite/platform/api';
import { Input, Refusal } from '@sales-suite/app-builder';
import { aiMode, aiWasHere } from '../core/ai.js';
import { workGoingOn } from '../core/busy.js';
import type { Core } from '../core/core.js';
import type { SalesUser } from '../core/users.js';
import { Views } from '../records/views.js';
import { throughOffice } from '../office/door.js';
import { doorRoutes } from '../routes/team-door.js';
import { aiKeyUsed } from '../team/ai-keys.js';
import type { Entered } from '../team/sign-in.js';
import { SignInFirst } from '../team/sign-in-errors.js';
import { cookieNames, fromThisComputer, looksLikeAi, NOTHING_HERE, overIn, stillWelcome, tidyNowAndThen, wasHere, whoAsks, type Visitor } from '../team/sign-in-gate.js';
import { teamOf } from '../team/state.js';
import { VERSION } from '../version.js';
import { NOT_THE_PAGE, lacksThePage, refusalForAi } from './ai-routes.js';
import { errorAnswer, errorForLog } from './errors.js';
import { readMultipart, type Multipart } from './multipart.js';
import { FileAnswer, type SalesCall, type SalesRoute } from './route.js';
import { serveWeb } from './web.js';

const JSON_LIMIT = 2 * 1024 * 1024;
/** Larger files come in parts (`files/parts.ts`). */
const UPLOAD_LIMIT = 9.5 * 1024 * 1024;

/** The known-device mark is kept this long. It lets nobody in; it only tells which count of wrong tries is this browser's. */
const DEVICE_DAYS = 180;
/** A request that stays open this long at most (the page that waits for changes) is given a timer for the end of its session. */
const LONGEST_WAIT_MS = 60_000;
/** After an answer that took this long, the server looks again whether the one who asked is still welcome. */
const WAITED_MS = 1_000;
const HEALTH = '/api/health';
const SHUTDOWN = '/api/shutdown';
/** The routes of the sign-in, which are open as far as each step allows. */
const DOOR = '/api/team/';
const NOT_FOR_AI = 'An AI program can\'t do this. The person does it in Sales Suite.';

export type LogLine = Readonly<Record<string, unknown>>;

export interface AppOptions {
  readonly core: Core;
  readonly routes: readonly SalesRoute[];
  /** The port in the addresses that this program answers to. */
  readonly port: number;
  readonly log?: (line: LogLine) => void;
  readonly webFolder?: string;
  /** What `POST /shutdown` must bring along, and what it does then. */
  readonly shutdown?: { readonly token: string; readonly stop: () => void };
  /** Where a team reaches this server over the internet, such as `https://crm.example.com`. With it the program answers there and nowhere else. */
  readonly publicAddress?: string | null;
  /** How an AI program on this same computer starts the connection. */
  readonly aiCommand?: AiView['command'];
}

/** An answer of the server is never a page, so nothing of it may be framed or run. */
const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY', 'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; sandbox", 'Cache-Control': 'no-store',
} as const;

/** PostgreSQL can't keep this character, neither in a text nor in JSON. */
function withoutNul(value: unknown): unknown {
  if (typeof value === 'string') return value.replaceAll('\0', '');
  if (Array.isArray(value)) return value.map(withoutNul);
  return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).map(([key, v]) => [key.replaceAll('\0', ''), withoutNul(v)])) : value;
}

function same(a: string, b: string): boolean {
  const [one, two] = [Buffer.from(a), Buffer.from(b)];
  return one.length === two.length && timingSafeEqual(one, two);
}
const header = ({ headers }: FastifyRequest, name: string): string => String(headers[name] ?? '');

/**
 * For whom a request is answered. Without a team there is one person, who is whoever reaches the program on their own computer.
 * In a team nobody stands in for somebody who is not signed in, whatever let the request come this far.
 */
export async function personOf(core: Core, visitor: Pick<Visitor, 'user' | 'team'>): Promise<SalesUser> {
  if (visitor.user) return visitor.user;
  if (visitor.team.mode !== 'solo') throw new SignInFirst();
  return core.users.owner(core.pageDb, visitor.team);
}

export function createApp({ core, routes, port, log = () => undefined, webFolder, shutdown, publicAddress = null, aiCommand = null }: AppOptions): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: JSON_LIMIT, routerOptions: { maxParamLength: 300 }, trustProxy: false, forceCloseConnections: 'idle' });
  const started = new WeakMap<FastifyRequest, number>();
  const visitors = new WeakMap<FastifyRequest, Visitor>();
  const local: ReadonlySet<string> = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  // A server for a team has one address, which the web server in front of it passes on as it is. Nothing else is believed about where a request was sent.
  const site = publicAddress ? new URL(publicAddress) : null;
  const hosts: ReadonlySet<string> = site ? new Set([site.host, ...local]) : local;
  const origins: ReadonlySet<string> = new Set(site ? [site.origin] : [...local].map((host) => `http://${host}`));
  const answersAt = site ? `This program only answers at ${site.origin}.` : `This program only answers at http://127.0.0.1:${port} and http://localhost:${port}.`;
  void app.register(cookie);

  app.addHook('onRequest', async (request, reply) => {
    started.set(request, performance.now());
    reply.headers(HEADERS);
    // Another website could point its own name at this computer, or send requests here from a page the person has open.
    const origin = request.headers.origin;
    // A picture, a hidden request or a link of another website sends no origin, but the browser says where it comes from: `same-site` is
    // another program on this computer. By the route, because an address can be written in several ways. A link to a page may come from anywhere.
    const fromElsewhere = /^(cross|same)-site$/i.test(header(request, 'sec-fetch-site')) && (request.routeOptions.url ?? request.url).startsWith('/api');
    if (!hosts.has(header(request, 'host').toLowerCase()) || (origin !== undefined && !origins.has(origin.toLowerCase())) || fromElsewhere) {
      throw new Refusal(403, answersAt);
    }
  });

  /** The browser keeps the session of a step that worked, and the mark of a device that was fully signed in. Null takes the session away. */
  const enter = (reply: FastifyReply, { team: { mode } }: Visitor, entered: Entered | null): void => {
    const names = cookieNames(mode);
    // No end date: the browser forgets the session when it is closed, and the server ends it long before that if nobody clicks.
    const kept = { httpOnly: true, sameSite: 'strict', path: '/', secure: mode === 'server' } as const;
    if (entered) reply.setCookie(names.session, entered.token, kept);
    else reply.clearCookie(names.session, kept);
    if (entered?.mark) reply.setCookie(names.device, entered.mark, { ...kept, maxAge: DEVICE_DAYS * 86_400 });
  };

  /**
   * Who asks, before anything of the request is read or done. The route that was found decides what is open, never the address as it
   * was written, and a route under /api/ that is not named here is closed to everybody who is not signed in.
   */
  app.addHook('onRequest', async (request, reply) => {
    const route = request.routeOptions.url;
    // Without a team nothing answers at the door for the other computers of an office: no page, no health check, no record.
    if (throughOffice(request.raw) && (await teamOf(core.pageDb)).mode === 'solo') throw new Refusal(404, NOTHING_HERE);
    // The health check of the server itself asks at its inner address. Nothing else is answered there.
    if (site && header(request, 'host').toLowerCase() !== site.host && route !== HEALTH) throw new Refusal(403, answersAt);
    // The pages themselves hold nothing of anybody. The two routes of the program on the desktop have rules of their own.
    if (!route?.startsWith('/api/') || route === HEALTH || route === SHUTDOWN) return;
    const visitor = await whoAsks(core, request, app.parseCookie(header(request, 'cookie')));
    visitors.set(request, visitor);
    if (visitor.team.mode === 'solo') return;
    // A browser sends the cookie of a session along from every page of the same site: from another program on this computer, or from
    // a neighbour of the server's name. Only the pages of this program itself ask here.
    if (header(request, 'sec-fetch-site') === 'same-site') throw new Refusal(403, answersAt);
    if (visitor.stale) enter(reply, visitor, null);
    tidyNowAndThen(core);
    // The routes of the sign-in say themselves how far somebody must have come.
    if (route.startsWith(DOOR)) return;
    if (!visitor.user) throw new SignInFirst();
    await wasHere(core, visitor, request, route);
  });
  // The address is left out on purpose: a search or a filter in it can be a person's name or number.
  app.addHook('onResponse', async (request, reply) => {
    if (request.routeOptions.url === HEALTH && reply.statusCode === 200) return;
    log({ method: request.method, route: request.routeOptions.url ?? '(none)', status: reply.statusCode, ms: Math.round(performance.now() - (started.get(request) ?? 0)), ...(isAi(request) && { ai: true }) });
  });
  app.setErrorHandler((error, request, reply) => {
    const { status, body, unexpected, retryAfter } = errorAnswer(error);
    if (unexpected) log({ level: 'error', method: request.method, route: request.routeOptions.url, ...errorForLog(error) });
    if (retryAfter !== undefined) reply.header('Retry-After', String(retryAfter));
    // An AI program reads the plain sentence in `error`.
    return reply.code(status).send(isAi(request) ? { ...body, error: body.message } : body);
  });
  const isAi = (request: FastifyRequest): boolean => visitors.get(request)?.ai ?? looksLikeAi(request);
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ message: NOTHING_HERE }));
  const parseJson = app.getDefaultJsonParser('error', 'error');
  // Fastify refuses an empty JSON body, but a DELETE or a plain click often has one.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    if (body === '') done(null, undefined);
    else parseJson(request, body as string, (error, parsed) => done(error, String(body).includes('\\u0000') ? withoutNul(parsed) : parsed));
  });
  app.addContentTypeParser('multipart/form-data', { parseAs: 'buffer', bodyLimit: UPLOAD_LIMIT }, (request, body, done) => {
    try {
      done(null, readMultipart(body as Buffer, request.headers['content-type'] ?? ''));
    } catch (error) {
      done(error as Error);
    }
  });
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) => {
    if (body.length === 0) done(null, undefined);
    else done(Object.assign(new Error('Unknown kind of body.'), { statusCode: 415 }));
  });

  /** The program on the desktop of this same computer, which proves itself with the token it gave the server at the start. */
  const fromDesktop = (request: FastifyRequest): boolean => shutdown !== undefined && same(header(request, 'x-desktop-token'), shutdown.token) && fromThisComputer(request);

  // In a team a stranger learns that the program is there and which version it is. What it is working on is told to the program on the desktop only.
  app.get(HEALTH, async (request) => {
    const short = { ok: true, app: 'sales-suite', version: VERSION };
    if ((await teamOf(core.pageDb)).mode !== 'solo' && !fromDesktop(request)) return short;
    const busyText = await workGoingOn(core);
    return { ...short, busy: busyText !== null, busyText };
  });

  app.post(SHUTDOWN, async (request, reply) => {
    if (!shutdown || !fromDesktop(request)) throw new Refusal(403, 'Only the program on the desktop can stop this server.');
    // The answer goes out first.
    reply.raw.once('finish', shutdown.stop);
    return reply.code(202).send({ ok: true });
  });

  // How an AI program on the computer that asks connects. The program of a joined computer answers this itself, with its own paths.
  app.get(`${API_BASE.replace('/crm', '')}/this-computer`, async (request) => {
    if (visitors.get(request)?.ai) throw new Refusal(403, NOT_FOR_AI);
    return { ai: aiCommand };
  });

  doorRoutes(app, { core, visitor: (request) => visitors.get(request)!, enter: (request, reply, entered) => enter(reply, visitors.get(request)!, entered) });

  for (const route of routes) {
    app.route({
      method: route.method, url: `${API_BASE}${route.path}`, bodyLimit: route.upload ? UPLOAD_LIMIT : JSON_LIMIT,
      // Before the body is read: what the AI may not do costs nothing.
      onRequest: async (request) => {
        const { ai, key, user } = visitors.get(request)!;
        if (!ai) {
          // An origin that is sent was already found to be this program's own.
          if (lacksThePage(route, request.headers)) throw new Refusal(403, NOT_THE_PAGE);
          return;
        }
        // In a team each person has their own switch: a key reaches what its person opened to their AI, and nothing of anybody else's choice.
        const of = user?.id ?? null;
        const refusal = refusalForAi(route, await aiMode(core.pageDb, of));
        if (refusal) throw new Refusal(403, refusal);
        if (!key) await aiWasHere(core.pageDb, clientName(request), core.now(), null);
        else if (await aiKeyUsed(core.db, key, clientName(request), core.now())) await aiWasHere(core.db, clientName(request), core.now(), of);
      },
      handler: async (request, reply) => answer(route, request, reply),
    });
  }

  async function answer(route: SalesRoute, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
    const multipart = request.headers['content-type']?.startsWith('multipart/form-data') === true;
    if (multipart !== (route.upload === true)) throw Object.assign(new Error('Another kind of body is expected.'), { statusCode: 415 });
    const upload = multipart ? request.body as Multipart : null;
    const visitor = visitors.get(request)!;
    const person = await personOf(core, visitor);
    const user: SalesCall['user'] = visitor.ai ? { ...person, through: 'AI' } : person;
    reply.header('x-design-generation', String(await core.generation()));
    // A changed field can mean rewriting a whole table, and an import a whole file.
    const plain = core.platform.context(user, route.work === 'builder' ? 'builder' : 'page', route.work === 'page' ? core.pageDb : core.db) as SalesCall['ctx'];
    const ctx: SalesCall['ctx'] = visitor.ai ? { ...plain, askPerson: (ask) => core.asks.answerTo(user.id, ask, core.now()) } : plain;
    const gone = new AbortController();
    request.raw.once('close', () => { if (!reply.raw.writableFinished) gone.abort(); });
    reply.raw.once('close', () => gone.abort());
    // A page that waits for changes must not outlive its session: it is answered when the session ends by itself.
    const left = overIn(visitor, core.now());
    const over = left !== null && left < LONGEST_WAIT_MS ? setTimeout(() => gone.abort(), left) : null;
    reply.raw.once('close', () => { if (over) clearTimeout(over); });
    const from = performance.now();
    const call: SalesCall = {
      core, user, ctx, views: new Views(core, ctx), file: upload?.file ?? null, gone: gone.signal, team: visitor.team, visit: visitor.visit, enter: (entered) => enter(reply, visitor, entered),
      params: new Input(request.params, 'The address'), query: new Input(request.query, 'The address'), body: new Input(upload ? upload.fields : request.body, 'The request'),
    };
    const result = await route.run(call);
    // Whoever was signed out, switched off or lost their key while the answer was being made does not get it.
    if (performance.now() - from > WAITED_MS && !(await stillWelcome(core, visitor))) throw new SignInFirst();
    reply.header('x-design-generation', String(await core.generation()));
    if (result instanceof FileAnswer) return sendFile(reply, result);
    // An explicit null: an empty answer would not be JSON.
    return reply.type('application/json; charset=utf-8').send(JSON.stringify(result ?? null));
  }

  if (webFolder) serveWeb(app, webFolder);
  return app;
}

/** The name an AI program gives itself, for the settings page. */
const clientName = (request: FastifyRequest): string => header(request, 'x-ai-client').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 100) || 'An AI program';

const INLINE = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/plain']);

function sendFile(reply: FastifyReply, file: FileAnswer): FastifyReply {
  const show = file.show === 'inline' && INLINE.has(file.contentType) ? 'inline' : 'attachment';
  const plain = file.fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return reply.type(show === 'inline' ? file.contentType : 'application/octet-stream')
    .header('Content-Disposition', `${show}; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`)
    .send(file.content instanceof Uint8Array ? Buffer.from(file.content) : Readable.from(file.content));
}
