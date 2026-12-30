import type { RunContext } from '../../contracts.js';
import type { Records } from '../../records/index.js';
import { rowMessage } from './messages.js';
import type { CheckedPlan } from './plan.js';

const MEMBER = 'CampaignMember';

/**
 * Adds the records of a batch to the campaign of the plan. Those that are in it already stay as they are. Gives the
 * new members' ids by record, and the reason by record where one was refused.
 */
export async function addToCampaign(records: Pick<Records, 'query' | 'saveMany'>, ctx: RunContext, { plan, describe }: CheckedPlan, ids: readonly string[], held = false): Promise<{ added: Map<string, string>; refused: Map<string, string> }> {
  const added = new Map<string, string>();
  const refused = new Map<string, string>();
  if (!plan.campaignId || ids.length === 0) return { added, refused };
  const link = `${describe.name}Id`;
  const { records: there } = await records.query(ctx, {
    object: MEMBER, fields: [link], filters: [{ field: 'CampaignId', operator: 'equals', value: plan.campaignId }, { field: link, operator: 'in', value: ids }],
  });
  const members = new Set(there.map((m) => m.values[link]));
  const missing = ids.filter((id) => !members.has(id));
  const results = await records.saveMany(ctx, MEMBER, missing.map((id) => ({
    values: { CampaignId: plan.campaignId!, [link]: id, ...(plan.campaignStatus && { Status: plan.campaignStatus }) },
  })));
  results.forEach((result, i) => {
    if (result.ok) added.set(missing[i]!, result.id);
    else refused.set(missing[i]!, `Saved, but not added to the campaign: ${rowMessage({ fields: [] }, result.errors, held)}`);
  });
  return { added, refused };
}
