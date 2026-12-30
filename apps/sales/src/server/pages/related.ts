import type { ObjectDef, RecordValues } from '@sales-suite/platform';
import type { RelatedListDef } from '@sales-suite/platform/api';
import { MANAGE_COLUMNS, relatedListSort, type CompactLayoutBody, type LayoutBody, type LayoutRelatedList } from '@sales-suite/platform/page-engine';
import type { SalesCall } from '../http/route.js';
import { actionViews } from './actions.js';

interface Standard {
  readonly label: (object: ObjectDef) => string;
  readonly object: (object: string) => string;
  readonly parentField: (object: string) => string;
  readonly columns: readonly string[];
}

const person = (object: string): boolean => object === 'Lead' || object === 'Contact';
const activity = (label: string): Standard => ({
  label: () => label, object: () => 'Task', parentField: (o) => (person(o) ? 'WhoId' : 'WhatId'), columns: ['Subject', 'ActivityDate', 'Status', 'OwnerId'],
});
/** Change lists are no records of their own: the page reads them from `/records/:object/:id/history`. */
const history = (label: (o: ObjectDef) => string): Standard => ({ label, object: (o) => `${o.replace(/__c$/, '')}History`, parentField: () => 'ParentId', columns: ['CreatedDate', 'Field', 'CreatedById', 'OldValue', 'NewValue'] });
const guests = (label: string): Standard => ({ label: () => label, object: () => 'EventRelation', parentField: () => 'EventId', columns: ['RelationId', 'Status'] });
const files: Standard = { label: () => 'Files', object: () => 'ContentDocumentLink', parentField: () => 'LinkedEntityId', columns: ['ContentDocumentId'] };

/** The names of lists that are not simply "the records whose lookup points here". */
const STANDARD: Readonly<Record<string, Standard>> = {
  RelatedActivityList: activity('Open Activities'),
  RelatedHistoryList: activity('Activity History'),
  RelatedFileList: files,
  RelatedActivityAttachmentList: { ...files, label: () => 'Attachments' },
  RelatedNoteList: { label: () => 'Notes & Attachments', object: () => 'Note', parentField: () => 'ParentId', columns: ['Title', 'CreatedById', 'LastModifiedDate'] },
  RelatedEntityHistoryList: history((o) => `${o.label} History`),
  RelatedOpportunityHistoryList: history(() => 'Stage History'),
  RelatedContactRoleList: { label: () => 'Contact Roles', object: () => 'OpportunityContactRole', parentField: () => 'OpportunityId', columns: ['ContactId', 'Role', 'IsPrimary'] },
  RelatedEventAttendeeAccept: guests('Accepted'),
  RelatedEventAttendeeDecline: guests('Declined'),
  RelatedEventAttendeeNotDecided: guests('Not Responded'),
};

/** Lists that are not called by the plural of their object. */
const LABELS: Readonly<Record<string, string>> = {
  'CampaignMember.CampaignId': 'Campaign Members', 'CampaignMember.LeadId': 'Campaign History', 'CampaignMember.ContactId': 'Campaign History', 'Campaign.ParentId': 'Child Campaigns',
  'ActionableListMember.ActionableListId': 'Members', 'UserDefinedLabelAssignment.LabelId': 'Record Assignments',
};

const HISTORY = 'RelatedEntityHistoryList';
/** Then the values from before are in the record's history, and the person finds it on the record's page whatever the layout says. */
async function changedByAi({ ctx }: SalesCall, record: RecordValues): Promise<boolean> {
  const id = record['Id'];
  return typeof id === 'string' && (await ctx.db.query("SELECT 1 FROM crm_field_history WHERE record_id = $1 AND through = 'AI' AND field <> 'created' LIMIT 1", [id])).rows.length > 0;
}

/** `record`: the one the lists belong to; the addresses of their buttons may use its fields. */
export async function relatedLists(call: SalesCall, object: ObjectDef, layout: LayoutBody | null, record: RecordValues): Promise<readonly RelatedListDef[]> {
  const lists = layout?.relatedLists ?? [];
  const found = await Promise.all([...lists, ...(!lists.some((l) => l.relatedList === HISTORY) && await changedByAi(call, record) ? [{ relatedList: HISTORY }] : [])].map(async (list) => {
    const [def, customButtons] = await Promise.all([relatedList(call, object, list), actionViews(call, list.customButtons ?? [], record)]);
    return def && { ...def, ...(list.excludeButtons?.length && { excludeButtons: list.excludeButtons }), ...(customButtons.length > 0 && { customButtons }) };
  }));
  return found.filter((l) => l !== null);
}

async function relatedList(call: SalesCall, parent: ObjectDef, list: LayoutRelatedList): Promise<RelatedListDef | null> {
  const { schemas } = call.views;
  const sort = relatedListSort(list);
  const standard = STANDARD[list.relatedList];
  if (standard) {
    const object = standard.object(parent.name);
    const known = await schemas.has(object);
    if (!known && !object.endsWith('History')) return null;
    return {
      name: list.relatedList, label: list.label || standard.label(parent), object, parentField: standard.parentField(parent.name),
      columns: known ? await readable(call, object, list.fields ?? standard.columns) : standard.columns, sort: sort ? [sort] : [],
    };
  }
  const [object = '', parentField = ''] = list.relatedList.split('.');
  if (!(await schemas.has(object)) || !(await schemas.field(object, parentField))) return null;
  const { labelPlural } = await schemas.describe(object);
  return {
    name: list.relatedList, label: list.label || (LABELS[list.relatedList] ?? labelPlural), object, parentField, columns: await readable(call, object, list.fields ?? await usualColumns(call, object)), sort: sort ? [sort] : [],
    ...(list.relatedList === 'CampaignMember.CampaignId' && { manageColumns: await readable(call, object, list.manage?.fields ?? MANAGE_COLUMNS) }),
  };
}

/** The columns a list of these records has when nobody chose any: those of its compact layout. */
export async function usualColumns(call: SalesCall, object: string): Promise<readonly string[]> {
  const layout = await compactLayoutOf(call, object);
  return layout?.body.fields ?? [(await call.views.schemas.describe(object)).nameField];
}

interface SearchLayoutBody {
  readonly searchResults?: { readonly fields?: readonly string[] };
  readonly lookupDialog?: { readonly fields?: readonly string[] };
}

/** The columns of an object in the search results or in a lookup, as its search layout has them. */
export async function foundColumns(call: SalesCall, object: string, place: keyof SearchLayoutBody): Promise<readonly string[]> {
  const layout = await call.core.platform.designs.getActive<SearchLayoutBody>(call.ctx, { kind: 'searchLayout', name: `${object}.Search` });
  const chosen = await readable(call, object, layout?.body[place]?.fields ?? []);
  return chosen.length > 0 ? chosen : usualColumns(call, object);
}

export async function compactLayoutOf({ core, ctx }: SalesCall, object: string) {
  const { designs } = core.platform;
  const def = await designs.getActive<{ compactLayoutAssignment?: string }>(ctx, { kind: 'object', name: object });
  const name = def?.body.compactLayoutAssignment?.replace(/^SYSTEM$/, 'System_Default') ?? 'System_Default';
  return designs.getActive<CompactLayoutBody>(ctx, { kind: 'compactLayout', name: `${object}.${name}` });
}

async function readable({ views }: SalesCall, object: string, columns: readonly string[]): Promise<readonly string[]> {
  const known = await Promise.all(columns.map((c) => views.schemas.field(object, c)));
  return columns.filter((_, i) => known[i] !== null);
}
