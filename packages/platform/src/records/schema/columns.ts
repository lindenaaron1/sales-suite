import type { FieldModel } from '../model.js';
import { valueType } from '../model.js';
import { columnName, quoted } from '../../db/names.js';
import { pgTypeOf } from '../save/write.js';

export interface ColumnPlan {
  readonly name: string;
  readonly type: string;
  /**
   * Holds record ids, which are ordered by bytes (digits, capitals, small letters). A server's own order follows a language
   * and mixes capitals and small letters. Set on the column, so that keys, list indexes and every query agree.
   */
  readonly holdsIds?: boolean;
}

/** The parts of a geolocation field: `Office__c` has `Office__Latitude__s` and `Office__Longitude__s`. */
export function locationParts(name: string): [string, string] {
  const base = name.replace(/__c$/, '');
  return [`${base}__Latitude__s`, `${base}__Longitude__s`];
}

/** The columns a field keeps its values in: none for formulas and other worked-out fields, two for a geolocation. */
export function columnsOf(field: FieldModel): ColumnPlan[] {
  if (field.type === 'location') return locationParts(field.name).map((n) => ({ name: columnName(n), type: 'numeric' }));
  return field.column ? [{ name: field.column, type: pgTypeOf(field), holdsIds: field.type === 'id' || field.type === 'reference' }] : [];
}

/**
 * How a column is written in CREATE TABLE and ADD COLUMN. A checkbox is never blank. One that starts checked does so for
 * new records only: a save writes the field's default, and records that were there stay unticked.
 */
export function columnDefinition(column: ColumnPlan): string {
  return `${quoted(column.name)} ${column.type}${column.holdsIds ? ' COLLATE "C"' : ''}${column.type === 'boolean' ? ' NOT NULL DEFAULT false' : ''}`;
}

export function isTextual(field: FieldModel): boolean {
  return pgTypeOf(field) === 'text' && valueType(field) !== 'encryptedstring';
}
