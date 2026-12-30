import type { FieldDef, JsonObject } from '../../../../../packages/platform/src/contracts';
import type { ReportFieldInfo, ReportTypeFields, ReportTypeInfo } from '../../../../../packages/platform/src/reports/describe';
import { objects, text } from '../../../../../packages/platform/src/reports/body';
import type { ListOption } from '../../../ui';
import { labelOfMade, madeOf, nameOfMade } from './report';

export type { ReportFieldInfo, ReportTypeFields, ReportTypeInfo };

/** One thing a report can show: a field of its type, a bucket or a row-level formula of the report itself. */
export interface ReportField extends ReportFieldInfo {
  readonly section: string;
  readonly made: 'bucket' | 'formula' | null;
}

const RESULTS: Readonly<Record<string, string>> = { number: 'double', double: 'double', int: 'double', currency: 'currency', percent: 'percent', text: 'string', string: 'string', date: 'date', datetime: 'datetime', boolean: 'boolean', checkbox: 'boolean' };
const NUMBERS = ['currency', 'double', 'int', 'percent'];
export const isNumber = (field: Pick<ReportFieldInfo, 'type'>): boolean => NUMBERS.includes(field.type);
export const isText = (field: ReportFieldInfo): boolean => !field.isDate && !isNumber(field) && field.type !== 'boolean';

function bucketField(item: JsonObject): ReportField {
  const labels = [...objects(item['values']).map((v) => text(v['value']) ?? ''), ...(item['useOther'] === false ? [] : [text(item['otherBucketLabel'])])].filter((l): l is string => Boolean(l));
  return { name: nameOfMade(item), label: labelOfMade(item), type: 'picklist', groupable: true, summarizable: false, isDate: false, picklist: [...new Set(labels)].map((l) => ({ value: l, label: l })), section: 'Bucket Fields', made: 'bucket' };
}
function formulaField(item: JsonObject): ReportField {
  const type = RESULTS[(text(item['dataType']) ?? 'number').toLowerCase()] ?? 'double';
  return { name: nameOfMade(item), label: labelOfMade(item), type, groupable: true, summarizable: NUMBERS.includes(type) || type === 'boolean', isDate: type === 'date' || type === 'datetime', section: 'Row-Level Formulas', made: 'formula' };
}

/** The fields of one report by name. `Lead$Company` and `Company` are the same field of a report on leads. */
export class FieldBook {
  readonly all: readonly ReportField[];
  readonly #byName = new Map<string, ReportField>();
  readonly #base: string;

  constructor(readonly type: ReportTypeFields | null, body: JsonObject = {}) {
    this.#base = `${type?.baseObject ?? ''}$`.toLowerCase();
    const own = (type?.sections ?? []).flatMap((s, i) => s.fields.map((f): ReportField => ({ ...f, label: i === 0 || !s.label.includes(': ') ? f.label : relatedLabel(s.label, f), section: s.label, made: null })));
    this.all = [...madeOf(body, 'buckets').map(bucketField), ...madeOf(body, 'customDetailFormulas').map(formulaField), ...own];
    for (const f of this.all) if (!this.#byName.has(this.#key(f.name))) this.#byName.set(this.#key(f.name), f);
  }

  #key(name: string): string {
    const key = name.toLowerCase();
    return key.startsWith(this.#base) && this.#base !== '$' ? key.slice(this.#base.length) : key;
  }
  find(name: string | null | undefined): ReportField | null {
    return name ? this.#byName.get(this.#key(name)) ?? null : null;
  }
  /** A field that is gone or hidden shows its name, so that the person can take it out. */
  label(name: string): string {
    return this.find(name)?.label ?? name;
  }
  options(fits: (field: ReportField) => boolean = () => true): ListOption[] {
    return this.all.filter(fits).map((f) => ({ value: f.name, label: f.label, group: f.section }));
  }
}

/** `Lead: Lead Owner` + `Full Name` is just "Lead Owner"; any other field of the owner is "Lead Owner: Title". */
function relatedLabel(section: string, field: ReportFieldInfo): string {
  const lookup = section.slice(section.indexOf(': ') + 2);
  return field.label === lookup ? field.label : `${lookup}: ${field.label}`;
}

/** For the filter inputs shared with the list views, which know fields of records. */
export const asFieldDef = (f: ReportField): FieldDef => ({
  object: '', name: f.name, label: f.label, type: f.type as FieldDef['type'], custom: false, createable: false, updateable: false, ...(f.picklist && { picklist: f.picklist }),
}) as FieldDef;

/** The columns a new report starts with: the name and the first few plain fields of its type. */
export function firstColumns(type: ReportTypeFields): string[] {
  const own = type.sections[0]?.fields ?? [];
  const usual = ['Name', 'Company', 'Subject', 'Status', 'StageName', 'Amount', 'CloseDate', 'ActivityDate', 'Phone', 'Email', 'CreatedDate'];
  const known = usual.flatMap((n) => own.filter((f) => f.name === n || f.name.endsWith(`$${n}`)).map((f) => f.name));
  return (known.length > 0 ? known : own.filter((f) => f.groupable && !f.name.endsWith('Id')).map((f) => f.name)).slice(0, 7);
}
/** The date a new report's date filter is about. */
export const firstDate = (type: ReportTypeFields): string | null => {
  const dates = (type.sections[0]?.fields ?? []).filter((f) => f.isDate);
  return (dates.find((f) => /(^|\$)CreatedDate$/.test(f.name)) ?? dates[0])?.name ?? null;
};

/** The fields two or more report types have in common, for the groups of a joined report. A bucket or a formula belongs to one block. */
export const commonFields = (books: readonly FieldBook[]): ReportField[] => (books[0]?.all ?? []).filter((f) => f.groupable && f.made === null && books.every((b) => b.find(f.name)?.groupable));
