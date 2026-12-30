import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { BadInput, Refusal } from '@sales-suite/app-builder';
import type { RecoveryCodesView, SignInAnswer, TeamState } from '@sales-suite/platform/team-api';
import type { Core } from '../core/core.js';
import { restoredOf } from '../team/after-restore.js';
import { anAdminIsThere, personById } from '../team/people.js';
import {
  changePassword, claim, confirmAuthenticator, invitationView, newCodes, secondStep, signIn, signOut, startAuthenticator, takeInvitation, type Entered,
} from '../team/sign-in.js';
import { NO_INVITATION, NO_TEAM, SignInFirst } from '../team/sign-in-errors.js';
import type { Visitor } from '../team/sign-in-gate.js';

/** What the routes of the sign-in need from the program around them. */
export interface Door {
  readonly core: Core;
  /** Who asks, as it was found before the body was read. */
  visitor(request: FastifyRequest): Visitor;
  /** Gives the browser the session of a step that worked, or with null takes it away. */
  enter(request: FastifyRequest, reply: FastifyReply, entered: Entered | null): void;
}

/** Nothing here takes more than a few short texts. */
const MOST_BYTES = 16 * 1024;
const BASE = '/api/team';
const NOT_FOR_AI = 'An AI program can\'t do this. The person does it in Sales Suite.';
const ONLY_THE_PAGE = 'Only the pages of Sales Suite do this.';
const NOTHING_TO_CLAIM = 'This server has an admin already, or it is not a server for a team.';
const CLAIM_CODE_WRONG = 'This code isn\'t right, or a newer one was made since. On the server, `sudo sales-suite claim-code` shows a new one.';

type Body = Readonly<Record<string, unknown>>;
/** How far somebody must have come for a route. `open`: anybody, also a stranger. */
type Needs = 'open' | 'second-step' | 'set-up-or-in' | 'in';

interface DoorRoute {
  readonly method: 'GET' | 'POST' | 'PUT';
  readonly path: string;
  readonly needs: Needs;
  run(visitor: Visitor, body: Body, request: FastifyRequest, reply: FastifyReply): Promise<unknown>;
}

function farEnough(needs: Needs, { visit: { session }, user }: Visitor): boolean {
  if (needs === 'open') return true;
  if (needs === 'second-step') return session?.step === 'second-step';
  if (needs === 'set-up-or-in') return session?.step === 'set-up' || user !== null;
  return user !== null;
}

/**
 * Signing in, and everything else that somebody does before they are in: `/api/team/…`. These are the only routes besides the health
 * check that answer a stranger in a team, so each says how far somebody must have come, and that is checked before the body is read.
 * In a program without a team there is nothing here but the state.
 */
export function doorRoutes(app: FastifyInstance, { core, visitor: visitorOf, enter }: Door): void {
  const { db } = core;

  /** What the pages ask first: whether there is a team, and how far this browser has come. */
  async function state({ team, visit: { session }, user }: Visitor): Promise<TeamState> {
    if (team.mode === 'solo') return { mode: 'solo', step: 'in', team: null };
    if (user) return { mode: team.mode, step: 'in', team: team.name, ...(user.rights.all && restoredOf(team) !== null && { afterRestore: true }) };
    if (session && session.step !== 'in' && (await personById(db, session.userId))?.state === 'active') return { mode: team.mode, step: session.step, team: team.name };
    return { mode: team.mode, step: team.mode === 'server' && !(await anAdminIsThere(db)) ? 'claim' : 'sign-in', team: team.name };
  }

  const routes: readonly DoorRoute[] = [
    { method: 'GET', path: '/state', needs: 'open', run: (visitor) => state(visitor) },
    {
      method: 'POST', path: '/sign-in', needs: 'open',
      run: async ({ visit }, body, request, reply): Promise<SignInAnswer> => {
        const entered = await signIn(core, body['loginName'], body['password'], visit);
        enter(request, reply, entered);
        return { step: entered.step };
      },
    },
    {
      method: 'POST', path: '/second-step', needs: 'second-step',
      run: async ({ visit }, body, request, reply): Promise<SignInAnswer> => {
        const entered = await secondStep(core, body['code'], visit);
        enter(request, reply, entered);
        return { step: entered.step };
      },
    },
    {
      method: 'POST', path: '/sign-out', needs: 'open',
      run: async ({ visit }, _body, request, reply) => {
        await signOut(core, visit);
        enter(request, reply, null);
        return { ok: true };
      },
    },
    {
      method: 'PUT', path: '/password', needs: 'in',
      run: async ({ visit }, body, request, reply): Promise<{ readonly ok: true; readonly keysEnded: number }> => {
        const { keysEnded, ...entered } = await changePassword(core, body['old'], body['next'], visit);
        enter(request, reply, entered);
        return { ok: true, keysEnded };
      },
    },
    {
      // The token comes in the body: an address is written into logs and histories, a body is not.
      method: 'POST', path: '/invitation/look', needs: 'open',
      run: async ({ visit }, body) => {
        const view = await invitationView(core, body['token'], visit);
        if (!view) throw new Refusal(404, NO_INVITATION);
        return view;
      },
    },
    {
      method: 'POST', path: '/invitation', needs: 'open',
      run: async ({ visit }, body, request, reply): Promise<SignInAnswer> => {
        const entered = await takeInvitation(core, body['token'], body['password'], visit);
        if (!entered) throw new Refusal(404, NO_INVITATION);
        enter(request, reply, entered);
        return { step: entered.step };
      },
    },
    {
      method: 'POST', path: '/claim', needs: 'open',
      run: async ({ team, visit }, body, request, reply): Promise<SignInAnswer> => {
        if (team.mode !== 'server' || await anAdminIsThere(db)) throw new Refusal(404, NOTHING_TO_CLAIM);
        const entered = await claim(core, body, visit);
        if (!entered) throw new BadInput(CLAIM_CODE_WRONG);
        enter(request, reply, entered);
        return { step: entered.step };
      },
    },
    { method: 'POST', path: '/authenticator', needs: 'set-up-or-in', run: ({ visit }, body) => startAuthenticator(core, body, visit) },
    {
      method: 'POST', path: '/authenticator/confirm', needs: 'set-up-or-in',
      run: async ({ visit }, body, request, reply): Promise<RecoveryCodesView> => {
        const { codes, keysEnded, entered } = await confirmAuthenticator(core, body['code'], visit);
        enter(request, reply, entered);
        return { codes, keysEnded };
      },
    },
    { method: 'POST', path: '/recovery-codes', needs: 'in', run: async ({ visit }, body): Promise<RecoveryCodesView> => ({ codes: await newCodes(core, body['password'], body['code'], visit) }) },
  ];

  for (const route of routes) {
    app.route({
      method: route.method, url: `${BASE}${route.path}`, bodyLimit: MOST_BYTES,
      onRequest: async (request) => {
        const visitor = visitorOf(request);
        if (visitor.team.mode === 'solo') {
          if (route.path !== '/state') throw new Refusal(404, NO_TEAM);
          return;
        }
        if (visitor.ai) throw new Refusal(403, NOT_FOR_AI);
        if (!farEnough(route.needs, visitor)) throw new SignInFirst();
        // A page of this program names itself with everything it sends that is not a plain question. An origin that is there was already found to be this program's own.
        if (route.method !== 'GET' && request.headers.origin === undefined) throw new Refusal(403, ONLY_THE_PAGE);
      },
      handler: async (request, reply) => {
        const sent: unknown = request.body ?? {};
        if (request.headers['content-type']?.startsWith('multipart/form-data') === true || typeof sent !== 'object' || sent === null || Array.isArray(sent)) throw Object.assign(new Error('Another kind of body is expected.'), { statusCode: 415 });
        const result = await route.run(visitorOf(request), sent as Body, request, reply);
        return reply.type('application/json; charset=utf-8').send(JSON.stringify(result));
      },
    });
  }
}
