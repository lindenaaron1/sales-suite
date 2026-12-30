import { API_BASE, type ApiError } from '../../../../packages/platform/src/api.js';
import { FORM, REPEATABLE } from '../../lib/write-guard';
import { teamMode } from '../../team/store';
import { noAnswer } from '../../team/words';
import { CrmError, type CrmRequest, type Transport } from './client';

/** The least wait; up to as much again on top, so that the requests of one page don't all come back together. */
const BUSY_WAIT_MS = 500;

/** Sends to the server this page came from. */
export function httpTransport(): Transport {
  return async ({ method, path, body, form, file, repeatable, formId }: CrmRequest) => {
    const once = (): Promise<Response> => fetch(`${API_BASE}${path}`, {
      method, cache: 'no-store',
      headers: { accept: file ? '*/*' : 'application/json', ...(method !== 'GET' && !form && { 'content-type': 'application/json' }), ...(repeatable && { [REPEATABLE]: '1' }), ...(formId && { [FORM]: formId }) },
      body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    let res: Response;
    try {
      res = await once();
      // Too many requests in one second: a question is asked once more. A save is not, so nothing is ever saved twice.
      if (res.status === 429 && (method === 'GET' || repeatable)) {
        await new Promise((go) => { setTimeout(go, BUSY_WAIT_MS + Math.random() * BUSY_WAIT_MS); });
        res = await once();
      }
    } catch {
      throw new CrmError(0, noAnswer(teamMode()));
    }
    const generation = Number(res.headers.get('x-design-generation') ?? NaN);
    const known = Number.isFinite(generation) ? generation : null;
    // Without a file name it is not the file (which may be JSON itself) but `{ url }`, where a large one can be fetched.
    if (res.ok && file) return { data: res.headers.has('content-disposition') || !/json/.test(res.headers.get('content-type') ?? '') ? await res.blob() : ((await res.json()) as unknown), generation: known };
    const text = await res.text();
    if (res.ok) return { data: text ? (JSON.parse(text) as unknown) : null, generation: known };
    let answer: Partial<ApiError> = {};
    try {
      answer = JSON.parse(text) as Partial<ApiError>;
    } catch {
      // Not an answer of the program, such as a page of something in front of it.
    }
    throw new CrmError(res.status, answer.message ?? `The server refused this (${res.status}). Try again.`, answer.errors ?? [], answer.current ?? null);
  };
}
