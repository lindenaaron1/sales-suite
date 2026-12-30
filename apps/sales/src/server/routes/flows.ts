import type { JsonObject } from '@sales-suite/platform';
import type { StartPlace } from '@sales-suite/platform/api';
import type { FlowValue } from '@sales-suite/platform/automation';
import { answerWaiting, waitingRuns, type Start } from '../core/run-question.js';
import { confirmedIn, Refusal } from '@sales-suite/app-builder';
import { runJob } from '../../jobs/jobs.js';
import { routesFor, type SalesCall } from '../http/route.js';
import { mayBuild } from '../team/need.js';

function placeIn(body: SalesCall['body']): StartPlace | null {
  if (!body.has('place') || body.raw('place') === null) return null;
  const place = body.within('place');
  return {
    kind: place.oneOf('kind', ['button', 'quickAction', 'page'] as const), name: place.designName('name'), part: place.textOrNull('part'), record: place.idOrNull('record'),
    page: place.has('page') && place.raw('page') !== null ? place.designName('page') : null,
  };
}

/** An automation with screens reads and saves for the person who clicks through it: nothing out of their reach comes onto a screen. */
const held = ({ core, ctx }: SalesCall) => core.gate.asPerson(ctx);

async function start(call: SalesCall) {
  const { core, params, body, user } = call;
  const ctx = await held(call);
  const wanted = body.has('debug') && body.raw('debug') !== null && body.raw('debug') !== false ? body.raw('debug') : null;
  // Trying out a draft or an old version shows every step with its values.
  if (wanted !== null && !mayBuild(user)) throw new Refusal(403, 'Only somebody who may use the App Builder can try an automation out.');
  const options = wanted !== null && wanted !== true ? body.within('debug') : null;
  const name = params.designName('name');
  const [recordId, inputs] = [body.idOrNull('recordId'), body.object('inputs', {})];
  const about: Start = { place: placeIn(body), recordId, inputs };
  return core.automation.screens.start(ctx, name, {
    recordId, inputs: inputs as { readonly [name: string]: FlowValue }, about: about as unknown as JsonObject, confirmed: confirmedIn(body),
    ...(wanted !== null && { debug: { rollback: options?.bool('rollback', true) ?? true, ...(options?.has('version') && { version: options.int('version', { min: 1 }) }) } }),
  });
}

/** `finish` is the button of the last screen; the engine knows by itself that nothing comes after it. */
async function step(call: SalesCall) {
  const { core, params, body } = call;
  const ctx = await held(call);
  const { screens } = core.automation;
  const request = { values: body.object('values', {}), confirmed: confirmedIn(body), ...(body.has('step') && { step: body.int('step') }) };
  const runId = params.text('runId', { max: 60 });
  switch (params.oneOf('step', ['next', 'previous', 'finish', 'refresh'] as const)) {
    case 'previous': return screens.previous(ctx, runId, request);
    case 'refresh': return screens.refresh(ctx, runId, request);
    default: return screens.next(ctx, runId, request);
  }
}

export const flowRoutes = routesFor('page', [
  { method: 'GET', path: '/flows/waiting', need: 'admin', run: ({ core, ctx }) => waitingRuns(core, ctx) },
  {
    method: 'POST', path: '/flows/waiting', need: 'admin',
    run: async ({ core, ctx, body }) => {
      const goOn = body.bool('goOn');
      const taken = await answerWaiting(core, ctx, { id: body.text('id', { max: 60 }), confirmed: body.int('confirmed', { max: Number.MAX_SAFE_INTEGER }), goOn });
      if (taken && goOn) core.background.start('scheduled-automations', async () => { await runJob(core, 'scheduled-automations'); });
      return waitingRuns(core, ctx);
    },
  },
  { method: 'POST', path: '/flows/:name/start', need: 'in', run: start },
  { method: 'POST', path: '/flows/runs/:runId/:step', need: 'in', run: step },
]);
