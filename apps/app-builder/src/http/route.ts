import type { Json, RunContext } from '@sales-suite/platform';
import type { Input } from './input.js';

/** One request, already read: who asks is in `ctx.user`. */
export interface ApiCall {
  readonly ctx: RunContext;
  readonly params: Input;
  readonly query: Input;
  readonly body: Input;
}

/** One route. Both apps' routes are plain lists of these, so that a test can walk all of them. */
export interface ApiRoute<C extends ApiCall = ApiCall> {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Below `/api/crm`, with `:name` for a parameter. */
  readonly path: string;
  /** The answer's body. */
  run(call: C): Promise<unknown>;
}

/** An answer other than 200, in words for the person. */
export class Refusal extends Error {
  override readonly name = 'Refusal';

  constructor(readonly status: 403 | 404 | 409 | 429 | 501 | 503, message: string, readonly current?: Json) {
    super(message);
  }
}

export const notFound = (what: string): Refusal => new Refusal(404, `${what} is not there any more, or you can't open it.`);
