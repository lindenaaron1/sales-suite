import type { RunContext } from '@sales-suite/platform';
import { SAID } from '@sales-suite/platform/api';
import { matchOf, recordMovers, type FlowBody } from '@sales-suite/platform/automation';
import type { BuilderDeps } from './deps.js';
import { Refusal } from './http/route.js';

/** A step that an AI program can't put into use, and whether it only writes something new. */
export interface StepForThePerson { readonly step: string; readonly onlyMakes: boolean }

/**
 * The first step of an automation that deletes records, or changes records other than the one that started it. Started by a
 * schedule, nobody does anything before it runs, so there every step that writes counts. Null when it has none.
 */
function stepOnOtherRecords(body: FlowBody, bySchedule = body.start?.triggerType === 'Scheduled'): StepForThePerson | null {
  const said = ({ label, name }: { readonly label?: string | null; readonly name: string }, onlyMakes = false): StepForThePerson => ({ step: label || name, onlyMakes });
  const [moved] = recordMovers(body);
  if (moved) return said({ name: moved.name ?? moved.path });
  const [gone] = body.recordDeletes ?? [];
  if (gone) return said(gone);
  // A schedule starts it for every record that its conditions find, so there the starting record is one of many.
  const changed = (body.recordUpdates ?? []).find((u) => bySchedule || !/^\$Record$/i.test(u.inputReference ?? ''));
  if (changed) return said(changed);
  const matched = (body.recordCreates ?? []).find((c) => Object.values(matchOf(c) ?? {}).includes('update'));
  if (matched) return said(matched);
  const [made] = bySchedule ? [...body.recordCreates ?? [], ...body.actionCalls ?? []] : [];
  return made ? said(made, true) : null;
}

type Flows = Pick<BuilderDeps, 'platform'>;
type Named = { readonly name: string; readonly body: FlowBody };
const isScheduled = (body: FlowBody): boolean => body.start?.triggerType === 'Scheduled';
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export interface Found { readonly where: string; readonly onlyMakes: boolean }

/** The first such step of an automation or of one that it calls, also through others. Null when an AI program may switch it on. */
export async function stepForThePerson({ platform: { designs } }: Flows, ctx: RunContext, body: FlowBody, bySchedule = isScheduled(body)): Promise<Found | null> {
  const seen = new Set<string>();
  const find = async (flow: FlowBody, inside: string | null): Promise<Found | null> => {
    const found = stepOnOtherRecords(flow, bySchedule);
    if (found) return { where: inside === null ? `the step "${found.step}"` : `the step "${found.step}" of "${inside}", which it calls`, onlyMakes: found.onlyMakes };
    for (const { flowName } of flow.subflows ?? []) {
      if (seen.has(flowName.toLowerCase())) continue;
      seen.add(flowName.toLowerCase());
      const called = await designs.getActive(ctx, { kind: 'flow', name: flowName });
      const deeper = called && await find(called.body as unknown as FlowBody, called.label);
      if (deeper) return deeper;
    }
    return null;
  };
  return find(body, null);
}

/** Whether a step of its own changes records other than the one that started it. */
export const changesOthers = (body: FlowBody): boolean => recordMovers(body).length > 0
  || (body.recordUpdates ?? []).some((u) => !/^\$Record$/i.test(u.inputReference ?? ''))
  || (body.recordCreates ?? []).some((c) => Object.values(matchOf(c) ?? {}).includes('update'));

/** The running automations that call this one, also through others. */
async function callersOf({ platform: { designs } }: Flows, ctx: RunContext, name: string): Promise<readonly (Named & { readonly label: string })[]> {
  const running = await designs.listActive<FlowBody>(ctx, { kind: 'flow' });
  const callsOf = new Map(running.map((f) => [f.name.toLowerCase(), (f.body.subflows ?? []).map((s) => s.flowName.toLowerCase())]));
  return running.filter((flow) => {
    if (same(flow.name, name)) return false;
    const reached = new Set([flow.name.toLowerCase()]);
    for (const one of reached) for (const called of callsOf.get(one) ?? []) reached.add(called);
    return reached.has(name.toLowerCase());
  });
}

/**
 * An AI program can't put an automation into use that deletes records, that changes records it picks by conditions, or that
 * a schedule starts and that writes anything: with "Build only" the person has allowed designs, not their records.
 * The automations it calls count too, as they run, and so does a schedule that starts an automation which calls this one.
 */
export async function refuseOtherRecordsForAi(deps: Flows, ctx: RunContext, { name, body }: Named, link = `The person switches it on ${SAID.personDoes}`): Promise<void> {
  if (ctx.user.through !== 'AI') return;
  const caller = isScheduled(body) ? undefined : (await callersOf(deps, ctx, name)).find((c) => isScheduled(c.body));
  const found = await stepForThePerson(deps, ctx, body, isScheduled(body) || caller !== undefined);
  if (found) {
    const what = found.onlyMakes ? `A schedule starts this automation${caller === undefined ? '' : ` (through "${caller.label}")`} with nobody doing anything, and it makes records or sends something` : 'This automation deletes or changes records that are already there';
    throw new Refusal(403, `${what} (${found.where}). ${link}`);
  }
  await refuseUnderCallersForAi(deps, ctx, name, link);
}

/**
 * What an automation gives back can decide which records its caller deletes. So the parts of such a caller are the person's too:
 * an AI program neither puts another version of them into use nor switches them off.
 */
export async function refuseUnderCallersForAi(deps: Flows, ctx: RunContext, name: string, link = `The person does this ${SAID.personDoes}`): Promise<void> {
  if (ctx.user.through !== 'AI') return;
  for (const caller of await callersOf(deps, ctx, name)) {
    const found = await stepForThePerson(deps, ctx, caller.body);
    if (found) throw new Refusal(403, `The running automation "${caller.label}" uses this one, and it writes to records by itself or picks records to change or delete (${found.where}). ${link}`);
  }
}
