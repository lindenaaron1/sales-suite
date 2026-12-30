import type { ApiCall, ApiRoute } from '@sales-suite/app-builder';
import type { RunContext } from '@sales-suite/platform';
import type { Core } from '../core/core.js';
import type { SalesUser } from '../core/users.js';
import type { Entered, Visit } from '../team/sign-in.js';
import type { Team } from '../team/state.js';
import type { Views } from '../records/views.js';
import type { Need } from '../team/need.js';
import type { UploadedFile } from './multipart.js';

export interface SalesCall extends ApiCall {
  readonly core: Core;
  readonly user: SalesUser;
  readonly ctx: RunContext & { readonly user: SalesUser };
  readonly views: Views;
  /** Only on a route with `upload`. */
  readonly file: UploadedFile | null;
  /** Goes off when the browser no longer waits, or when the server stops. */
  readonly gone: AbortSignal;
  /** How the program runs, as it was read for this request. */
  readonly team: Team;
  /** Where the request came from and which session it has, for the routes of the sign-in. */
  readonly visit: Visit;
  /** Gives the browser the session of a step that worked. With null it takes the session away. */
  enter(entered: Entered | null): void;
}

/** `page`: somebody waits for it on a page. `builder`: it changes designs. `data`: imports and exports, which may take long. */
export type Work = 'page' | 'builder' | 'data';

export interface SalesRoute extends ApiRoute<SalesCall> {
  readonly work: Work;
  /** What it asks of whoever calls it. It is asked before the route runs, for every route in one place. */
  readonly need: Need;
  /** Takes `multipart/form-data` with one file; its other parts are the body. */
  readonly upload?: boolean;
}

/** An answer that is a file. */
export class FileAnswer {
  constructor(readonly content: Uint8Array | AsyncIterable<Uint8Array>, readonly contentType: string, readonly fileName: string, readonly show: 'inline' | 'attachment' = 'attachment') {}
}

/** Gives every route of a list the same kind of work. */
export function routesFor(work: Work, routes: readonly Omit<SalesRoute, 'work'>[]): SalesRoute[] {
  return routes.map((route) => ({ ...route, work }));
}
