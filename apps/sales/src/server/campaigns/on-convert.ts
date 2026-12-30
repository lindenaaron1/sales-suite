import type { RunContext } from '@sales-suite/platform';
import type { SalesCall } from '../http/route.js';
import { MEMBER } from './member-hook.js';

export interface Converted {
  readonly leadId: string;
  readonly contactId: string;
  /** Null when none was made; one that was there already keeps its own campaign. */
  readonly newOpportunityId: string | null;
}

/**
 * The contact takes the lead's place in its campaigns; the lead stays named on the member. The campaign
 * the lead was in last becomes the opportunity's Primary Campaign Source.
 */
export async function moveMemberships({ core, user }: SalesCall, tx: RunContext, { leadId, contactId, newOpportunityId }: Converted): Promise<void> {
  const { records } = core.platform;
  const quiet = core.platform.context(user, 'job', tx.db);
  const campaigns = async (field: string, id: string) => (await records.query(quiet, {
    object: MEMBER, fields: ['CampaignId', 'ContactId'], filters: [{ field, operator: 'equals', value: id }], sort: [{ field: 'LastModifiedDate', direction: 'desc' }, { field: 'Id', direction: 'desc' }],
  })).records;
  const ofLead = await campaigns('LeadId', leadId);
  const [last] = ofLead;
  if (!last) return;
  const ofContact = new Set((await campaigns('ContactId', contactId)).map((m) => m.values['CampaignId']));
  const moving = ofLead.filter((m) => !m.values['ContactId'] && !ofContact.has(m.values['CampaignId']!));
  await records.saveMany(quiet, MEMBER, moving.map(({ id }) => ({ id, values: { ContactId: contactId } })), { allOrNone: true, allowSystemFields: true });
  if (newOpportunityId) await records.update(quiet, 'Opportunity', newOpportunityId, { CampaignId: last.values['CampaignId']! });
}
