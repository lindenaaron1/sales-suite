import type { AuthenticatorView, InvitationView, NewInvitation, PersonRow, RecoveryCodesView, SignInAnswer, TeamState, TurningOnView } from '@sales-suite/platform/team-api';
import { PORT, type Answer, type ServerWorld } from '../server/world.js';
import { codeAt, STEP, tokensIn } from './codes.js';
import type { Asker } from './hunt.js';

const HOST = `127.0.0.1:${PORT}`;
const ORIGIN = `http://${HOST}`;

/** One request with its answer, for whoever looks over a visitor's shoulder. */
export interface Seen {
  readonly by: Asker;
  readonly method: string;
  readonly path: string;
  /** Everything that was sent, as text. */
  readonly sent: string;
  readonly answer: Answer;
}

type Send = Readonly<Record<string, string>>;

/** A browser: it keeps the cookies it is given and names its page with each request. With a key it is an AI program instead. */
export class Visitor {
  readonly #cookies = new Map<string, string>();
  readonly #world: Pick<ServerWorld, 'app'>;
  readonly #key: string | null;
  /** Is told of every answer. */
  watch: ((seen: Seen) => void) | null = null;

  constructor(world: Pick<ServerWorld, 'app'>, readonly who: Asker, key: string | null = null) {
    this.#world = world;
    this.#key = key;
  }

  /** Another browser with the same cookies, such as one that kept them after signing out. */
  twin(): Visitor {
    const other = new Visitor(this.#world, this.who, this.#key);
    for (const [name, value] of this.#cookies) other.#cookies.set(name, value);
    return other;
  }

  get cookies(): readonly string[] {
    return [...this.#cookies.values()];
  }

  /** `/leads` is below `/api/crm`; a path that starts with `/api/` or `/!` is taken as it stands, the second without its mark. */
  async ask<T = any>(method: string, path: string, body?: unknown, headers: Send = {}): Promise<Answer<T>> {
    return this.#send(method, path, body === undefined ? undefined : JSON.stringify(body), 'application/json', headers);
  }

  async upload<T = any>(path: string, fileName: string, content: string | Buffer, fields: Send = {}, contentType = 'text/plain'): Promise<Answer<T>> {
    const line = '----made-up-boundary';
    const parts = Object.entries(fields).map(([name, value]) => Buffer.from(`--${line}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
    const file = [Buffer.from(`--${line}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: ${contentType}\r\n\r\n`), Buffer.from(content), Buffer.from(`\r\n--${line}--\r\n`)];
    return this.#send('POST', path, Buffer.concat([...parts, ...file]), `multipart/form-data; boundary=${line}`, {});
  }

  /** The same, but for one that has to work. */
  async must<T = any>(method: string, path: string, body?: unknown, headers: Send = {}): Promise<T> {
    const answer = await this.ask<T>(method, path, body, headers);
    if (answer.status >= 300) throw new Error(`${this.who}: ${method} ${path} gave ${answer.status}: ${answer.bytes.toString('utf8').slice(0, 600)}`);
    return answer.body;
  }

  async #send(method: string, path: string, payload: string | Buffer | undefined, contentType: string, more: Send): Promise<Answer> {
    const url = path.startsWith('/!') ? path.slice(2) : path.startsWith('/api/') ? path : `/api/crm${path}`;
    const own: Record<string, string> = this.#key === null
      ? { origin: ORIGIN, 'sec-fetch-site': 'same-origin', ...(this.#cookies.size > 0 && { cookie: [...this.#cookies].map(([name, value]) => `${name}=${value}`).join('; ') }) }
      : { 'x-ai': '1', 'x-ai-client': 'Test Client', authorization: `Bearer ${this.#key}`, 'x-ai-key': this.#key };
    const answer = await this.#world.app.inject({
      method: method as 'GET', url, headers: { host: HOST, ...own, ...(payload !== undefined && { 'content-type': contentType }), ...more }, ...(payload !== undefined && { payload }),
    });
    if (this.#key === null) this.#keep(answer.headers['set-cookie']);
    const json = String(answer.headers['content-type'] ?? '').startsWith('application/json');
    const given: Answer = { status: answer.statusCode, body: json ? answer.json() : answer.body, headers: answer.headers, bytes: answer.rawPayload };
    this.watch?.({ by: this.who, method, path: url, sent: `${url}\n${payload === undefined ? '' : payload.toString()}`, answer: given });
    return given;
  }

  #keep(given: string | readonly string[] | undefined): void {
    for (const line of given === undefined ? [] : typeof given === 'string' ? [given] : given) {
      const [pair = '', ...about] = line.split(';').map((part) => part.trim());
      const at = pair.indexOf('=');
      const [name, value] = [pair.slice(0, at), pair.slice(at + 1)];
      const over = about.some((a) => /^max-age=(0|-\d+)$/i.test(a)) || about.some((a) => /^expires=/i.test(a) && Date.parse(a.slice(8)) <= Date.UTC(1971, 0));
      if (value === '' || over) this.#cookies.delete(name);
      else this.#cookies.set(name, value);
    }
  }
}

/** What a person knows and has with them. */
export interface Pass {
  readonly loginName: string;
  readonly password: string;
  readonly secret: string;
  readonly recovery: readonly string[];
}

/** Each code counts once, so the clock goes on by a step before a code is typed in. */
export function nextCode({ clock }: Pick<ServerWorld, 'clock'>, secret: string): string {
  clock.now = new Date(clock.now.getTime() + STEP);
  return codeAt(secret, clock.now.getTime());
}

/** What a person types once more before something that matters much: their password and a new code from their app. */
export function proofOf(world: Pick<ServerWorld, 'clock'>, { password, secret }: Pick<Pass, 'password' | 'secret'>): { readonly password: string; readonly code: string } {
  return { password, code: nextCode(world, secret) };
}

/** The last part of joining: the authenticator app. */
export async function setUp(world: ServerWorld, visitor: Visitor): Promise<{ readonly secret: string; readonly recovery: readonly string[] }> {
  const { secret } = await visitor.must<AuthenticatorView>('POST', '/api/team/authenticator', {});
  const { codes } = await visitor.must<RecoveryCodesView>('POST', '/api/team/authenticator/confirm', { code: nextCode(world, secret) });
  const { step } = await visitor.must<TeamState>('GET', '/api/team/state');
  if (step !== 'in') throw new Error(`After setting up the authenticator the step is "${step}", not "in".`);
  return { secret, recovery: codes };
}

export async function signIn(world: ServerWorld, visitor: Visitor, { loginName, password, secret }: Pick<Pass, 'loginName' | 'password' | 'secret'>): Promise<void> {
  const first = await visitor.must<SignInAnswer>('POST', '/api/team/sign-in', { loginName, password });
  if (first.step !== 'second-step') throw new Error(`After the password the step is "${first.step}", not "second-step".`);
  const { step } = await visitor.must<SignInAnswer>('POST', '/api/team/second-step', { code: nextCode(world, secret) });
  if (step !== 'in') throw new Error(`After the code the step is "${step}", not "in".`);
}

/** The token of an invitation, found by asking the server about each text that could be one. */
export async function tokenOf(visitor: Visitor, text: string): Promise<{ readonly token: string; readonly view: InvitationView }> {
  for (const token of tokensIn(text)) {
    const answer = await visitor.ask<InvitationView>('POST', '/api/team/invitation/look', { token });
    if (answer.status === 200) return { token, view: answer.body };
  }
  throw new Error('No token in the text of the invitation opens it.');
}

export const passwordOf = (who: string): string => `Lantern-${who}-Harbor-57-quiet`;

/** A new person opens the invitation, chooses a password and sets up the authenticator. */
export async function join(world: ServerWorld, visitor: Visitor, { text, person }: Pick<NewInvitation, 'text'> & { readonly person: Pick<PersonRow, 'loginName'> }, password: string): Promise<Pass> {
  const { token } = await tokenOf(visitor, text);
  const { step } = await visitor.must<SignInAnswer>('POST', '/api/team/invitation', { token, password });
  if (step !== 'set-up') throw new Error(`After choosing a password the step is "${step}", not "set-up".`);
  return { loginName: person.loginName, password, ...await setUp(world, visitor) };
}

/**
 * Turns the team on, as the person in front of the main computer does, and gives the first admin: the form, the first code of their
 * authenticator app, and the last step after the recovery codes were shown. `again`: the people of a team before who may sign in
 * again. The one place in these tests that knows how a team starts.
 */
export async function turnOn(world: ServerWorld, visitor: Visitor, first: { readonly name: string; readonly loginName: string; readonly password: string }, again: readonly string[] = []): Promise<Pass> {
  const { secret, start } = await visitor.must<TurningOnView>('POST', '/team/office/on', { team: 'Example Office', ...first, again });
  const { codes } = await visitor.must<RecoveryCodesView>('POST', '/team/office/on/confirm', { code: nextCode(world, secret), start });
  const { step } = await visitor.must<SignInAnswer>('POST', '/team/office/on/finish', { start });
  if (step !== 'in') throw new Error(`After turning the team on the step is "${step}", not "in".`);
  return { loginName: first.loginName, password: first.password, secret, recovery: codes };
}
