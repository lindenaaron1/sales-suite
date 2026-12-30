import type { ImportFieldsView, ImportPlan, ImportView } from '../../api.js';
import type { FieldDef, ObjectDescribe, RunContext } from '../../contracts.js';
import { fieldForPerson } from '../../records/index.js';
import type { TableColumn } from '../read/table.js';

/**
 * Fields an import writes only when a person maps them on purpose and agrees: statuses, stages and notes. Never suggested.
 */
export const GUARDED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  Lead: ['Status', 'Description', 'HasOptedOutOfEmail'],
  Task: ['Status', 'Description'],
  Opportunity: ['StageName', 'Description'],
  Note: ['Title', 'Body'],
  Account: ['Description'],
  Contact: ['Description', 'HasOptedOutOfEmail'],
};

/** Once ticked, no import takes them off again, and neither does undoing one. */
export const NEVER_CLEARED: ReadonlySet<string> = new Set(['HasOptedOutOfEmail']);

const byName = (describe: ObjectDescribe, name: string): FieldDef | undefined => describe.fields.find((f) => f.name.toLowerCase() === name.toLowerCase());

export function fieldNamed(describe: ObjectDescribe, name: string | null | undefined): FieldDef | undefined {
  return name ? byName(describe, name) : undefined;
}

export function isGuarded(object: string, field: string): boolean {
  return GUARDED_FIELDS[object]?.includes(field) === true;
}

/** What a column may be mapped to: every field the person may fill in, and the id to match on. */
export function importableFields(ctx: RunContext, describe: ObjectDescribe): FieldDef[] {
  return describe.fields.filter((field) => {
    if (field.name === 'Id') return true;
    const own = fieldForPerson(ctx, field);
    return own !== null && (own.createable || own.updateable);
  });
}

export function canMatch(field: FieldDef): boolean {
  return ['id', 'string', 'email', 'phone', 'url', 'picklist', 'double', 'int', 'currency', 'date'].includes(field.type);
}

/** The record's id, an id from elsewhere or a unique field; also the name and the e-mail. */
export function matchFields(ctx: RunContext, describe: ObjectDescribe): FieldDef[] {
  const usable = importableFields(ctx, describe).filter(canMatch);
  const own = usable.filter((f) => f.name !== 'Id' && (f.unique || f.externalId));
  const others = usable.filter((f) => !own.includes(f) && (f.name === describe.nameField || (f.name === 'Email' && f.type === 'email')));
  return [...own, ...usable.filter((f) => f.name === 'Id'), ...others];
}

export function isRequired(field: FieldDef): boolean {
  const hasDefault = field.defaultValue !== undefined || !!field.defaultValueFormula || field.picklist?.some((p) => p.default && p.active !== false) === true;
  return field.required === true && field.createable && !hasDefault && !['boolean', 'autonumber'].includes(field.type) && field.name !== 'OwnerId';
}

export function fieldsView(ctx: RunContext, describe: ObjectDescribe, hasCampaigns: boolean): ImportFieldsView {
  return {
    fields: importableFields(ctx, describe).map((f) => ({ name: f.name, label: f.label, type: f.type, required: isRequired(f), guarded: isGuarded(describe.name, f.name) })),
    matchFields: matchFields(ctx, describe).map((f) => ({ name: f.name, label: f.label })),
    hasCampaigns, hasLeadSource: byName(describe, 'LeadSource') !== undefined,
  };
}

const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** For each column the field with the same API name or label. A label two fields share, and a guarded field, give none. */
export function suggestFields(ctx: RunContext, describe: ObjectDescribe, columns: readonly TableColumn[]): Map<string, string> {
  const names = new Map<string, string>();
  const labels = new Map<string, string | null>();
  for (const field of importableFields(ctx, describe)) {
    if (isGuarded(describe.name, field.name)) continue;
    names.set(field.name.toLowerCase(), field.name);
    for (const word of new Set([plain(field.label), plain(field.name.replace(/__c$/, ''))])) {
      labels.set(word, labels.has(word) && labels.get(word) !== field.name ? null : field.name);
    }
  }
  const found = new Map<string, string>();
  const used = new Set<string>();
  const exact = (text: string): string | undefined => names.get(text.trim().toLowerCase());
  const guesses: ((column: string) => string | null | undefined)[] = [
    exact,
    // Our own exports write "Email (Email2__c)" when two fields share a label.
    (column) => exact(/\(([\w.]+)\)\s*$/.exec(column)?.[1] ?? ''),
    (column) => labels.get(plain(column)),
  ];
  for (const guess of guesses) {
    for (const { name } of columns) {
      const field = found.has(name) ? null : guess(name);
      if (!field || used.has(field)) continue;
      found.set(name, field);
      used.add(field);
    }
  }
  return found;
}

/** A saved mapping laid over the columns of this file, by heading. */
export function applyMap(mapping: ImportPlan['mapping'], columns: readonly { readonly name: string }[]): ImportPlan['mapping'] {
  const saved = new Map(mapping.map((m) => [plain(m.column), m.field]));
  return columns.map(({ name }) => ({ column: name, field: saved.get(plain(name)) ?? null }));
}

export function viewColumns(columns: readonly TableColumn[], suggested: ReadonlyMap<string, string>): ImportView['columns'] {
  return columns.map(({ name, samples }) => ({ name, samples, suggested: suggested.get(name) ?? null }));
}
