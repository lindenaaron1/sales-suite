/** Talks to Sales Suite: on this computer, or with a key also on the server of a team. Every tool goes through here, so every check and every version of the program holds for the AI too. */

export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };
export type JsonObject = { readonly [key: string]: Json };

/** Something the AI is told in plain words, with what it can correct. */
export class PlainError extends Error {
  constructor(message: string, readonly status: number | null = null, readonly problems: readonly string[] = []) {
    super(message);
  }
}

export const DEFAULT_URL = 'http://127.0.0.1:4620';
const OPEN_FIRST = 'Open Sales Suite first, then try again. It has to be running on this computer.';
/** A change of a field can rewrite a whole table. An AI program that waits less long gives up by itself, and the work goes on. */
const SLOWEST = 120_000;

const HERE: readonly string[] = ['127.0.0.1', 'localhost'];
const isHere = (url: string): boolean => HERE.includes(new URL(url).hostname);

/** A setting that was left empty, or that the program which starts this one did not fill in, is not there. */
function setting(value: string | undefined): string | null {
  const text = value?.trim() ?? '';
  return text === '' || text.startsWith('${') ? null : text;
}

/**
 * The key of a person in a team, which says whose AI program this is. It comes from the environment and from nowhere else, and it goes
 * into one header and nowhere else: no answer of a tool, no error and no line that is written anywhere holds it.
 */
export function programKey(given: string | undefined): string | null {
  const key = setting(given);
  if (key === null) return null;
  if (!/^ssk_[A-Za-z0-9_-]{20,200}$/.test(key)) throw new PlainError('SALES_SUITE_KEY is not a key of Sales Suite. A key starts with ssk_. Copy it again from Settings, AI connection.');
  return key;
}

/**
 * The address of the program. Without a key it is always on this computer, whatever the settings say. With a key it may be the server
 * of a team, and then it has to be https: over plain http the key would travel where others can read it.
 */
export function programUrl(given: string | undefined, key: string | null = null): string {
  const text = setting(given);
  if (text === null) return DEFAULT_URL;
  const url = URL.canParse(text) ? new URL(text) : null;
  const here = url !== null && url.protocol === 'http:' && HERE.includes(url.hostname);
  const elsewhere = url !== null && key !== null && url.protocol === 'https:' && url.username === '' && url.password === '';
  if (!url || !(here || elsewhere)) {
    throw new PlainError(key === null
      ? `SALES_SUITE_URL has to be an address on this computer, such as ${DEFAULT_URL}. For the server of a team, SALES_SUITE_KEY has to be set too.`
      : `SALES_SUITE_URL has to start with https://, or be an address on this computer, such as ${DEFAULT_URL}.`);
  }
  return url.origin;
}

/** A header holds plain letters only. */
export const headerText = (name: string): string => name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 100) || 'AI program';

export interface Program {
  readonly url: string;
  call<T = any>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T>;
}

interface ErrorBody {
  readonly message?: string;
  readonly error?: string;
  readonly errors?: readonly { readonly field?: string | null; readonly message: string }[];
}

/** What the program says is wrong, each thing once. */
function problemsOf({ message, error, errors = [] }: ErrorBody): readonly string[] {
  // A message that begins with the label of its field ("Pet: ...") needs no name in front.
  const all = errors.map((e) => (e.field && !e.message.includes(e.field) && !/^[^:.]{1,60}: /.test(e.message) ? `${e.field}: ${e.message}` : e.message));
  const first = message ?? error;
  return [...new Set([...(first && !all.some((m) => m.endsWith(first)) ? [first] : []), ...all])];
}

export function connect(url: string, client: () => string, key: string | null = null): Program {
  const notThere = isHere(url) ? OPEN_FIRST : `Sales Suite does not answer at ${url}. Check SALES_SUITE_URL, and that the server of your team is running.`;
  return {
    url,
    async call<T>(method: string, path: string, body?: unknown): Promise<T> {
      let answer: Response;
      let text: string;
      try {
        answer = await fetch(`${url}/api/crm${path}`, {
          method, redirect: 'error', signal: AbortSignal.timeout(SLOWEST),
          headers: { 'x-ai': '1', 'x-ai-client': headerText(client()), accept: 'application/json', ...(key !== null && { authorization: `Bearer ${key}` }), ...(body !== undefined && { 'content-type': 'application/json' }) },
          ...(body !== undefined && { body: JSON.stringify(body) }),
        });
        text = await answer.text();
      } catch (error) {
        if (error instanceof Error && error.name === 'TimeoutError') throw new PlainError('Sales Suite did not answer within two minutes. Read back what you wanted to change before you try again.');
        throw new PlainError(notThere);
      }
      let read: unknown;
      try {
        read = text === '' ? null : JSON.parse(text);
      } catch {
        // While it starts, and when another program has the port.
        throw new PlainError(answer.status === 503 ? 'Sales Suite is still starting. Try again in a moment.' : `Something else than Sales Suite answers at ${url}. ${isHere(url) ? OPEN_FIRST : 'Check SALES_SUITE_URL.'}`, answer.status);
      }
      if (answer.ok) return read as T;
      const problems = problemsOf((read ?? {}) as ErrorBody);
      throw new PlainError(problems[0] ?? `Sales Suite answered with the error ${answer.status}.`, answer.status, problems);
    },
  };
}

/** A name as one part of an address. "." and ".." would lead to another one. */
export const seg = (name: string): string => {
  if (/^\.{1,2}$/.test(name)) throw new PlainError(`"${name}" is not a name.`);
  return encodeURIComponent(name);
};
