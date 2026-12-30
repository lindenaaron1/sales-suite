import type { DescribeView, LayoutRelatedList, ObjectDef } from '../../engine';

/** The names of lists that are not simply the records whose lookup points here. `rows`: whose fields can be columns. */
const SPECIAL: readonly { readonly name: string; readonly label: string; readonly rows: string | null; readonly columns: readonly string[]; readonly on?: readonly string[] }[] = [
  { name: 'RelatedActivityList', label: 'Open Activities', rows: 'Task', columns: ['Subject', 'IsTask', 'ActivityDate', 'Status', 'Owner.Name'] },
  { name: 'RelatedHistoryList', label: 'Activity History', rows: 'Task', columns: ['Subject', 'IsTask', 'ActivityDate', 'Owner.Name', 'LastModifiedDate'] },
  { name: 'RelatedFileList', label: 'Files', rows: null, columns: [] },
  { name: 'RelatedNoteList', label: 'Notes', rows: null, columns: [] },
  { name: 'RelatedEntityHistoryList', label: 'Field History', rows: null, columns: [] },
  { name: 'RelatedContactRoleList', label: 'Contact Roles', rows: 'OpportunityContactRole', columns: ['ContactId', 'Role', 'IsPrimary'], on: ['Opportunity'] },
  { name: 'RelatedOpportunityHistoryList', label: 'Stage History', rows: null, columns: [], on: ['Opportunity'] },
];
const special = (name: string) => SPECIAL.find((s) => s.name === name);

/** Records that only tie things together or have a place of their own on the page. There is no related list for them. */
const NO_LIST: readonly string[] = ['Task', 'Event', 'Note', 'ContentDocumentLink', 'EntitySubscription', 'EventRelation', 'FeedItem', 'FeedComment', 'TopicAssignment', 'UserDefinedLabelAssignment', 'ActionableListMember'];

/** The object whose fields can be columns; null for lists with columns of their own. */
export const rowObject = (list: string): string | null => (list.includes('.') ? list.split('.')[0]! : special(list)?.rows ?? null);
export const defaultColumns = (list: string): readonly string[] => special(list)?.columns ?? (list.includes('.') ? ['Name'] : []);

interface ListButton { readonly value: string; readonly label: string }
const NEW: readonly ListButton[] = [{ value: 'New', label: 'New' }];
const HISTORY: readonly ListButton[] = [{ value: 'AddToCampaign', label: 'Add to Campaign' }];
const LIST_BUTTONS: Readonly<Record<string, readonly ListButton[]>> = {
  RelatedFileList: [], RelatedActivityAttachmentList: [], RelatedEntityHistoryList: [], RelatedOpportunityHistoryList: [],
  RelatedEventAttendeeAccept: [], RelatedEventAttendeeDecline: [], RelatedEventAttendeeNotDecided: [],
  'CampaignMember.CampaignId': [{ value: 'AddLeads', label: 'Add Leads' }, { value: 'AddContacts', label: 'Add Contacts' }, { value: 'ManageMembers', label: 'Manage Campaign Members' }],
  'CampaignMember.LeadId': HISTORY, 'CampaignMember.ContactId': HISTORY, 'ActionableListMember.ActionableListId': [{ value: 'AddMembers', label: 'Add Members' }],
};
/** The standard buttons Sales draws above a list. A layout keeps the ones that are switched off. */
export const standardButtons = (list: string): readonly ListButton[] => LIST_BUTTONS[list] ?? NEW;


/** The list with these buttons ticked. Names the Builder does not know stay switched off. */
export function withButtons(list: LayoutRelatedList, shown: readonly string[], custom: readonly string[]): LayoutRelatedList {
  const { excludeButtons = [], customButtons: _, ...rest } = list;
  const known = standardButtons(list.relatedList).map((b) => b.value);
  const off = [...excludeButtons.filter((b) => !known.includes(b)), ...known.filter((b) => !shown.includes(b))];
  return { ...rest, ...(off.length > 0 && { excludeButtons: off }), ...(custom.length > 0 && { customButtons: custom }) };
}

const wordsOf =(name: string): string => name.replace(/^Related|List$/g, '').replace(/([a-z])([A-Z])/g, '$1 $2') || name;

export interface RelatedChoice { readonly name: string; readonly label: string }
/** Every related list this object can show. */
export function relatedChoices(describe: DescribeView | null, objects: readonly ObjectDef[]): readonly RelatedChoice[] {
  const own = SPECIAL.filter((s) => !s.on || (describe !== null && s.on.includes(describe.name)));
  const children = (describe?.childRelationships ?? []).flatMap((c) => {
    const child = objects.find((o) => o.name === c.object);
    return child && !NO_LIST.includes(c.object) && !own.some((s) => s.rows === c.object) ? [{ name: `${c.object}.${c.field}`, label: child.labelPlural }] : [];
  });
  const twice = (label: string): boolean => children.filter((c) => c.label === label).length > 1;
  return [
    ...own, ...children.map((c) => (twice(c.label) ? { ...c, label: `${c.label} (${c.name.split('.')[1]})` } : c)),
  ].map(({ name, label }) => ({ name, label })).sort((a, b) => a.label.localeCompare(b.label));
}
export const relatedLabel = (name: string, choices: readonly RelatedChoice[]): string => choices.find((c) => c.name === name)?.label ?? wordsOf(name);
