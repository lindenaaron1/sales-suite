import { BadInput, notFound } from '@sales-suite/app-builder';
import type { SalesCall } from '../http/route.js';
import { MEMBER } from './member-hook.js';

const LINKS = { Lead: 'LeadId', Contact: 'ContactId' } as const;
const MOST = 2000;

export interface AddedMembers {
  readonly added: number;
  /** In the campaign already, and left as they were. */
  readonly already: number;
  /** In the campaign already, and given the new status. */
  readonly changed: number;
  readonly refused: readonly { readonly id: string; readonly message: string }[];
}

/** Adds leads or contacts to a campaign. Those that are in it keep their status unless `overwrite` says otherwise. */
export async function addMembers(call: SalesCall, campaignId: string): Promise<AddedMembers> {
  const { core, ctx, body, views } = call;
  const { records } = core.platform;
  const link = LINKS[body.oneOf('object', ['Lead', 'Contact'] as const)];
  const ids = [...new Set(body.ids('ids', MOST))];
  const overwrite = body.bool('overwrite', false);
  const status = await memberStatus(call);
  if (ids.length === 0) throw new BadInput('Select at least one record and try again.');
  await views.get('Campaign', campaignId, ['Id']);

  const { records: there } = await records.query(ctx, {
    object: MEMBER, fields: [link, 'Status'], filters: [{ field: 'CampaignId', operator: 'equals', value: campaignId }, { field: link, operator: 'in', value: ids }],
  });
  const members = new Map(there.map((m) => [String(m.values[link]), m]));
  const missing = ids.filter((id) => !members.has(id));
  const refused: { id: string; message: string }[] = [];
  const saved = await records.saveMany(ctx, MEMBER, missing.map((id) => ({ values: { CampaignId: campaignId, [link]: id, Status: status } })));
  saved.forEach((result, i) => { if (!result.ok) refused.push({ id: missing[i]!, message: result.errors.map((e) => e.message).join(' ') }); });
  const added = missing.length - refused.length;

  const other = overwrite ? [...members].filter(([, m]) => m.values['Status'] !== status) : [];
  const given = await records.saveMany(ctx, MEMBER, other.map(([, { id }]) => ({ id, values: { Status: status } })));
  given.forEach((result, i) => { if (!result.ok) refused.push({ id: other[i]![0], message: result.errors.map((e) => e.message).join(' ') }); });
  const changed = given.filter((r) => r.ok).length;
  return { added, already: members.size - other.length, changed, refused };
}

async function memberStatus({ body, views }: SalesCall): Promise<string> {
  const status = body.text('status', { max: 255 });
  const field = await views.schemas.field(MEMBER, 'Status');
  if (!field?.picklist?.some((p) => p.value === status && p.active !== false)) throw new BadInput('Choose a member status.');
  return status;
}

/** One status for the ticked members of a campaign. */
export async function setMemberStatus(call: SalesCall, campaignId: string): Promise<{ readonly changed: number }> {
  const status = await memberStatus(call);
  const ids = await membersIn(call, campaignId);
  const results = await call.core.platform.records.saveMany(call.ctx, MEMBER, ids.map((id) => ({ id, values: { Status: status } })), { allOrNone: true });
  return { changed: results.length };
}

/** Takes the ticked members out of the campaign. The leads and contacts themselves stay. */
export async function removeMembers(call: SalesCall, campaignId: string): Promise<{ readonly removed: number }> {
  const { records } = call.core.platform;
  const ids = await membersIn(call, campaignId);
  await records.transaction(call.ctx, async (tx) => {
    for (const id of ids) await records.remove(tx, MEMBER, id);
  }, { repeatable: true });
  return { removed: ids.length };
}

async function membersIn({ core, ctx, body }: SalesCall, campaignId: string): Promise<readonly string[]> {
  const asked = [...new Set(body.ids('memberIds', MOST))];
  if (asked.length === 0) throw new BadInput('Select at least one record and try again.');
  const { records } = await core.platform.records.query(ctx, {
    object: MEMBER, fields: ['Id'], filters: [{ field: 'CampaignId', operator: 'equals', value: campaignId }, { field: 'Id', operator: 'in', value: asked }],
  });
  if (records.length < asked.length) throw notFound('One of these campaign members');
  return asked;
}
