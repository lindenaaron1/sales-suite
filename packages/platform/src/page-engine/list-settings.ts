import type { JsonObject } from '../contracts.js';

export type ListDisplay = 'table' | 'split' | 'kanban';
export type ListAggregate = 'Count' | 'Sum' | 'Average';
/** `summarizeBy`: the money that is added up above each column of the board. */
export interface KanbanSettings { readonly groupBy: string; readonly summarizeBy: string | null }
export interface ListChart {
  /** Blank: "Leads By Lead Status". */
  readonly name: string;
  readonly type: 'column' | 'bar' | 'donut';
  readonly aggregate: ListAggregate;
  readonly field: string | null;
  readonly groupBy: string;
}
export interface IntelligenceSettings {
  /** Between Name and Last Activity. */
  readonly columns: readonly string[];
  /** The columns that can be changed in the table. */
  readonly editable: readonly string[];
  /** The picklists under the filter button. */
  readonly filterFields: readonly string[];
  /** A record without an activity for longer than this is "Idle". */
  readonly idleDays: number;
}

/** The setting `List_Settings_<object>`: how the lists of an object start out for a person who has not chosen anything else there. */
export interface ListSettings {
  readonly display: ListDisplay;
  /** Null: the first picklist of the object. */
  readonly kanban: KanbanSettings | null;
  /** Null: one by the board's field and one by the owner. */
  readonly charts: readonly ListChart[] | null;
  /** The columns where records are searched and ticked, as for a campaign's members. Empty: the name alone. */
  readonly pickColumns: readonly string[];
  /** Only for leads, contacts and accounts. */
  readonly intelligence: IntelligenceSettings | null;
}
const LIST_SETTING = 'List_Settings_';
export const listSetting = (object: string): string => `${LIST_SETTING}${object}`;
export const listSettingObject = (name: string): string | null => (name.toLowerCase().startsWith(LIST_SETTING.toLowerCase()) ? name.slice(LIST_SETTING.length) || null : null);

const count = (type: ListChart['type'], groupBy: string): ListChart => ({ name: '', type, aggregate: 'Count', field: null, groupBy });
const NOTHING: ListSettings = { display: 'table', kanban: null, charts: null, pickColumns: [], intelligence: null };
export const USUAL_LIST_SETTINGS: Readonly<Record<string, ListSettings>> = {
  Lead: {
    display: 'table', kanban: { groupBy: 'Status', summarizeBy: null }, charts: [count('donut', 'LeadSource'), count('column', 'Status'), count('donut', 'OwnerId')],
    pickColumns: ['Name', 'Company', 'City', 'Phone', 'Email', 'Status'],
    intelligence: { columns: ['Title', 'Company', 'Status', 'LeadSource'], editable: ['Company', 'Status', 'LeadSource'], filterFields: ['Status', 'LeadSource'], idleDays: 30 },
  },
  Contact: { ...NOTHING, pickColumns: ['Name', 'AccountId', 'Title', 'Phone', 'Email'], intelligence: { columns: ['Title', 'AccountId', 'LeadSource'], editable: ['LeadSource'], filterFields: ['LeadSource'], idleDays: 30 } },
  Account: { ...NOTHING, pickColumns: ['Name', 'BillingCity', 'Phone', 'Website'], intelligence: { columns: ['Type', 'Industry', 'Phone'], editable: [], filterFields: ['Type', 'Industry'], idleDays: 30 } },
  Opportunity: { ...NOTHING, kanban: { groupBy: 'StageName', summarizeBy: 'Amount' }, charts: [count('column', 'StageName'), count('donut', 'OwnerId')], pickColumns: ['Name', 'AccountId', 'StageName', 'CloseDate'] },
  Task: { ...NOTHING, display: 'split', kanban: { groupBy: 'Status', summarizeBy: null }, charts: [count('column', 'Status'), count('donut', 'OwnerId')] },
  Campaign: { ...NOTHING, kanban: { groupBy: 'Status', summarizeBy: null }, charts: [count('column', 'Status'), count('donut', 'OwnerId')] },
};

const DISPLAYS: readonly unknown[] = ['table', 'split', 'kanban'];
const CHARTS: readonly unknown[] = ['column', 'bar', 'donut'];
const AGGREGATES: readonly unknown[] = ['Count', 'Sum', 'Average'];
type Raw<T> = { readonly [K in keyof T]?: unknown } | null | undefined;
const texts = (value: unknown, usual: readonly string[]): readonly string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : usual);
const word = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/** What a design says, and the usual where it says nothing. */
export function listSettingsOf(object: string, body: Readonly<Record<string, unknown>> | null | undefined): ListSettings {
  const usual = USUAL_LIST_SETTINGS[object] ?? NOTHING;
  const { display, kanban, charts, pickColumns, intelligence } = (body ?? {}) as Raw<ListSettings> & object;
  const [board, view] = [kanban as Raw<KanbanSettings>, intelligence as Raw<IntelligenceSettings>];
  const kept = Array.isArray(charts) ? (charts as readonly Raw<ListChart>[]).filter((c) => word(c?.groupBy) !== null && CHARTS.includes(c?.type) && AGGREGATES.includes(c?.aggregate)) : null;
  return {
    display: DISPLAYS.includes(display) ? display as ListDisplay : usual.display,
    kanban: word(board?.groupBy) ? { groupBy: word(board?.groupBy)!, summarizeBy: word(board?.summarizeBy) } : usual.kanban,
    charts: kept?.length ? kept.map((c) => ({ name: word(c?.name) ?? '', type: c!.type as ListChart['type'], aggregate: c!.aggregate as ListAggregate, field: word(c?.field), groupBy: word(c?.groupBy)! })) : usual.charts,
    pickColumns: texts(pickColumns, usual.pickColumns),
    intelligence: usual.intelligence && {
      columns: texts(view?.columns, usual.intelligence.columns), editable: texts(view?.editable, usual.intelligence.editable), filterFields: texts(view?.filterFields, usual.intelligence.filterFields),
      idleDays: typeof view?.idleDays === 'number' && Number.isInteger(view.idleDays) && view.idleDays > 0 ? view.idleDays : usual.intelligence.idleDays,
    },
  };
}

export const LIST_SETTINGS: readonly { readonly name: string; readonly label: string; readonly body: JsonObject }[] = Object.entries(USUAL_LIST_SETTINGS).map(([object, settings]) => ({
  name: listSetting(object), label: `List view settings: ${object}`,
  body: { object, description: 'How the lists of this object start out: the display, the board, the charts and the Intelligence View.', ...(structuredClone(settings) as unknown as JsonObject) },
}));
