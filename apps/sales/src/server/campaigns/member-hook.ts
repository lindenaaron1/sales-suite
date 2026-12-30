import { SaveError, type Platform, type RecordChange, type RunContext, type SaveHook } from '@sales-suite/platform';
import { today } from '../core/clock.js';

export const MEMBER = 'CampaignMember';

interface StatusField { readonly valueSet?: { readonly valueSetDefinition?: { readonly value?: readonly { readonly valueName: string; readonly responded?: boolean }[] } } }
/** The member statuses that count as a response: a box of each value of the field. */
async function respondedIn(ctx: RunContext, designs: Platform['designs']): Promise<ReadonlySet<unknown>> {
  const field = await designs.getActive<StatusField>(ctx, { kind: 'field', name: `${MEMBER}.Status` });
  const values = field?.body.valueSet?.valueSetDefinition?.value ?? [];
  // A field that a person changed before there was a box to tick: "Responded" counts.
  if (!values.some((v) => v.responded !== undefined)) return new Set(['Responded']);
  return new Set(values.filter((v) => v.responded === true).map((v) => v.valueName));
}

const refusal = (code: string, message: string): SaveError => new SaveError([{ field: null, code, message }]);
const keyOf = (campaign: unknown, who: unknown): string => `${String(campaign)}/${String(who)}`;

export const campaignMembers = (designs: () => Platform['designs']): SaveHook => ({
  name: 'Campaign members',
  async beforeSaveMany(ctx, all) {
    const refused = new Map<string, SaveError>();
    const changes = all.filter((c) => c.object === MEMBER);
    if (changes.length === 0) return refused;
    const counts = await respondedIn(ctx, designs());
    for (const { old, record: { values } } of changes) {
      const responded = counts.has(values['Status']);
      if (responded === (old?.values['HasResponded'] === true)) continue;
      values['HasResponded'] = responded;
      if (responded) values['FirstRespondedDate'] ??= today(ctx);
    }
    const added = changes.filter((c) => c.isNew);
    if (added.length === 0) return refused;
    const taken = await membersOf(ctx, added);
    for (const { record: { id, values } } of added) {
      const who = [values['LeadId'], values['ContactId']].filter((v) => v !== null && v !== undefined && v !== '');
      if (who.length !== 1) {
        refused.set(id, refusal('FIELD_INTEGRITY_EXCEPTION', 'Choose a lead or a contact.'));
        continue;
      }
      const key = keyOf(values['CampaignId'], who[0]);
      if (taken.has(key)) refused.set(id, refusal('DUPLICATE_VALUE', 'Already a campaign member.'));
      taken.add(key);
    }
    return refused;
  },
});

/** Who is in these campaigns already. Of a campaign, a lead or a contact out of the person's reach nothing is said: the save refuses it like one that is not there. */
async function membersOf(ctx: RunContext, added: readonly RecordChange[]): Promise<Set<string>> {
  const ids = (field: string): string[] => [...new Set(added.flatMap(({ record }) => (record.values[field] ? [String(record.values[field])] : [])))].sort();
  const campaigns = ids('CampaignId');
  // Two people adding the same lead at the same moment take turns.
  await ctx.db.query('SELECT id FROM o_campaign WHERE id = ANY ($1::text[]) ORDER BY id FOR NO KEY UPDATE', [campaigns]);
  const open = ([['Campaign', 'campaignid'], ['Lead', 'leadid'], ['Contact', 'contactid']] as const).flatMap(([object, column]) => {
    const reach = ctx.reach?.(object, 't');
    return reach ? [` AND (m.${column} IS NULL OR EXISTS (SELECT 1 FROM o_${object.toLowerCase()} t WHERE t.id = m.${column} AND (${reach})))`] : [];
  }).join('');
  const { rows } = await ctx.db.query<{ campaignid: string; leadid: string | null; contactid: string | null }>(
    `SELECT m.campaignid, m.leadid, m.contactid FROM o_campaignmember m WHERE NOT m.isdeleted AND m.campaignid = ANY ($1::text[]) AND (m.leadid = ANY ($2::text[]) OR m.contactid = ANY ($3::text[]))${open}`,
    [campaigns, ids('LeadId'), ids('ContactId')]);
  return new Set(rows.flatMap((r) => [r.leadid, r.contactid].flatMap((who) => (who ? [keyOf(r.campaignid, who)] : []))));
}
