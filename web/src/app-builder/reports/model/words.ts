// The words for what a report's body holds in codes.
import { objects, text } from '../../../../../packages/platform/src/reports/body';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { formatDate, inSentence } from '../../../ui';
import { operatorWords, valueWords } from '../../objects/filters/rows';
import { asFieldDef, isNumber, type FieldBook, type ReportField } from './fields';
import { kindOf, readEntry, type CriterionEntry, type TimeFrame } from './report';

export const GRANULARITY_WORDS: readonly { readonly value: string; readonly label: string }[] = [
  ['Day', 'Day'], ['Week', 'Calendar Week'], ['Month', 'Calendar Month'], ['Quarter', 'Calendar Quarter'], ['Year', 'Calendar Year'], ['FiscalQuarter', 'Fiscal Quarter'], ['FiscalYear', 'Fiscal Year'],
  ['MonthInYear', 'Calendar Month in Year'], ['DayInMonth', 'Calendar Day in Month'],
].map(([value, label]) => ({ value: value!, label: label! }));

export const AGGREGATE_WORDS = [
  { value: 'Sum', label: 'Sum' }, { value: 'Average', label: 'Average' }, { value: 'Maximum', label: 'Max' }, { value: 'Minimum', label: 'Min' }, { value: 'Median', label: 'Median' },
] as const;
export const UNIQUE = { value: 'Unique', label: 'Unique Count' } as const;
/** What can be worked out over a column. Numbers and checkboxes have it all, everything else can only be counted. */
export const aggregatesFor = (field: ReportField | null): readonly { readonly value: string; readonly label: string }[] => (field?.summarizable ? [...AGGREGATE_WORDS, UNIQUE] : [UNIQUE]);

const START: Readonly<Record<string, string>> = { Sum: 'Sum of', Average: 'Average', Maximum: 'Largest', Minimum: 'Smallest', Median: 'Median', Unique: 'Unique Count of' };
/** "Average Connect Rate", as the engine names a measure. */
export const measureWords = (book: FieldBook, column: string | null, aggregate: string): string => (column === null || aggregate === 'RowCount' ? 'Record Count' : `${START[aggregate] ?? aggregate} ${book.label(column)}`);

export interface IntervalGroup { readonly label: string; readonly items: readonly { readonly value: string; readonly label: string }[] }
const interval = ([key, label]: readonly [string, string]): { readonly value: string; readonly label: string } => ({ value: `INTERVAL_${key}`, label });
export const ALL_TIME = 'ALL';
/** The ranges of the standard date filter in the order of the list. */
export const INTERVALS: readonly IntervalGroup[] = [
  { label: 'Day', items: ([['YESTERDAY', 'Yesterday'], ['TODAY', 'Today'], ['TOMORROW', 'Tomorrow'], ['LAST7', 'Last 7 Days'], ['LAST30', 'Last 30 Days'], ['LAST60', 'Last 60 Days'], ['LAST90', 'Last 90 Days'], ['LAST120', 'Last 120 Days'],
    ['NEXT7', 'Next 7 Days'], ['NEXT30', 'Next 30 Days'], ['NEXT60', 'Next 60 Days'], ['NEXT90', 'Next 90 Days'], ['NEXT120', 'Next 120 Days']] as const).map(interval) },
  { label: 'Calendar Week', items: ([['LASTWEEK', 'Last Week'], ['THISWEEK', 'This Week'], ['NEXTWEEK', 'Next Week']] as const).map(interval) },
  { label: 'Calendar Month', items: ([['LASTMONTH', 'Last Month'], ['THISMONTH', 'This Month'], ['NEXTMONTH', 'Next Month'], ['LASTTHISMONTH', 'Current and Previous Month'], ['THISNEXTMONTH', 'Current and Next Month']] as const).map(interval) },
  { label: 'Calendar Quarter', items: ([['CURRENTQ', 'Current CQ'], ['CURNEXTQ', 'Current and Next CQ'], ['CURPREVQ', 'Current and Previous CQ'], ['NEXTQ', 'Next CQ'], ['PREVQ', 'Previous CQ'], ['CURNEXT3Q', 'Current and Next 3 CQ']] as const).map(interval) },
  { label: 'Calendar Year', items: ([['CURY', 'Current CY'], ['PREVY', 'Previous CY'], ['PREV2Y', 'Previous 2 CY'], ['AGO2Y', '2 CY Ago'], ['NEXTY', 'Next CY'], ['PREVCURY', 'Current and Previous CY'], ['PREVCUR2Y', 'Current and Previous 2 CY'], ['CURNEXTY', 'Current and Next CY']] as const).map(interval) },
  { label: 'Fiscal Quarter', items: ([['CURRENT', 'Current FQ'], ['CURNEXT1', 'Current and Next FQ'], ['CURPREV1', 'Current and Previous FQ'], ['NEXT1', 'Next FQ'], ['PREV1', 'Previous FQ'], ['CURNEXT3', 'Current and Next 3 FQ']] as const).map(interval) },
  { label: 'Fiscal Year', items: ([['CURFY', 'Current FY'], ['PREVFY', 'Previous FY'], ['PREV2FY', 'Previous 2 FY'], ['AGO2FY', '2 FY Ago'], ['NEXTFY', 'Next FY'], ['PREVCURFY', 'Current and Previous FY'], ['PREVCUR2FY', 'Current and Previous 2 FY'], ['CURNEXTFY', 'Current and Next FY']] as const).map(interval) },
];
const INTERVAL_WORDS = new Map(INTERVALS.flatMap((g) => g.items.map((i) => [i.value, i.label] as const)));

export function timeWords(t: TimeFrame | null): string {
  if (!t) return 'All Time';
  if (t.interval !== 'INTERVAL_CUSTOM') return INTERVAL_WORDS.get(t.interval.toUpperCase()) ?? t.interval;
  const [from, to] = [t.start && (formatDate(t.start) || t.start), t.end && (formatDate(t.end) || t.end)];
  return from && to ? `${from} - ${to}` : from ? `On or after ${from}` : to ? `On or before ${to}` : 'All Time';
}

/** "My leads", "All leads": whose records. The word is the plural of the report's main object. */
export const scopeOptions = (plural: string): readonly { readonly value: string; readonly label: string }[] => [{ value: 'organization', label: `All ${inSentence(plural)}` }, { value: 'user', label: `My ${inSentence(plural)}` }, { value: 'team', label: `My team's ${inSentence(plural)}` }];
export const scopeWords = (scope: string, plural: string): string => scopeOptions(plural).find((o) => o.value === (scope === 'mine' ? 'user' : scope))?.label ?? `All ${inSentence(plural)}`;

export function entryWords(book: FieldBook, entry: CriterionEntry): string {
  if (entry.columnToColumn) return `${operatorWords(entry.operator)} ${book.label(entry.value)}`;
  const field = book.find(entry.column);
  const operator = entry.operator === 'between' ? 'between' : operatorWords(entry.operator);
  return `${operator} ${entry.value === '' ? '""' : valueWords(field ? asFieldDef(field) : undefined, entry.value)}`;
}
export const criterionWords = (book: FieldBook, item: JsonObject): string => { const entry = readEntry(item); return `${book.label(entry.column)} ${entryWords(book, entry)}`; };

/** "Leads with Activities". */
export function crossWords(item: JsonObject, base: string, labelOf: (object: string) => string): string {
  const inner = objects(item['criteriaItems']).length;
  const object = text(item['relatedTable']) ?? '';
  return `${base} ${text(item['operation'])?.toLowerCase() === 'without' ? 'without' : 'with'} ${labelOf(object)}${inner ? ` (${inner} ${inner === 1 ? 'filter' : 'filters'})` : ''}`;
}

export const FORMAT_WORDS = { Tabular: 'Tabular', Summary: 'Summary', Matrix: 'Matrix', MultiBlock: 'Joined' } as const;
export const formatWords = (body: JsonObject): string => FORMAT_WORDS[kindOf(body)];

/** The kind of a number, for the pattern of its text. */
export const numberType = (field: ReportField | null): 'currency' | 'percent' | 'number' => (field && isNumber(field) && (field.type === 'currency' || field.type === 'percent') ? field.type : 'number');
