import type { FieldDef, FieldError, ObjectDescribe } from '../../contracts.js';

/**
 * Why a row was refused, for the person who made the file. The engine's own messages are for programs and can
 * quote the database; those of validation rules and locked rules are written for people and stay as they are.
 */
export function rowMessage(describe: Pick<ObjectDescribe, 'fields'>, errors: readonly FieldError[], held = false): string {
  return [...new Set(errors.map((error) => inWords(describe, error, held)))].join('; ');
}

/** A record that a save didn't find. `held`: records can be closed to the person, and it may as well be one of those. */
export const notThere = (held: boolean): string => (held ? "The record isn't there any more, or you can't open it" : 'The record was deleted a moment ago');

function inWords(describe: Pick<ObjectDescribe, 'fields'>, { field: name, code, message }: FieldError, held: boolean): string {
  const field = name ? describe.fields.find((f) => f.name === name) : undefined;
  const label = field?.label ?? 'A field';
  switch (code) {
    case 'REQUIRED_FIELD_MISSING': return `${label} is required, and this row has nothing for it`;
    case 'INVALID_TYPE_ON_FIELD_IN_RECORD': return `${label}: ${field ? notA(field) : 'this value does not fit the field'}`;
    case 'STRING_TOO_LONG': return `${label}: the text is too long${lengthLimit(message)}`;
    case 'NUMBER_OUTSIDE_VALID_RANGE': return `${label}: the number is too large for this field`;
    case 'NUMBER_TOO_MANY_DECIMALS': case 'NUMBER_WRITTEN_WRONG': return message;
    case 'INVALID_EMAIL_ADDRESS': return `${label}: this is not an e-mail address`;
    case 'INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST': return `${label}: this value is not in the field's list`;
    case 'MALFORMED_ID': return `${label}: this is not a record ID`;
    case 'INVALID_CROSS_REFERENCE_KEY': case 'FIELD_INTEGRITY_EXCEPTION': return field ? `${label}: there is no such record` : message;
    case 'DUPLICATE_VALUE': return field ? `${label}: another record already has this value, and it must be unique` : 'Another record already has a value of this row that must be unique';
    case 'INVALID_FIELD': case 'INVALID_FIELD_FOR_INSERT_UPDATE': return 'You are not allowed to fill in one of these fields';
    case 'ENTITY_IS_DELETED': return notThere(held);
    case 'CANNOT_UPDATE_CONVERTED_LEAD': return 'This lead was converted, so it can no longer be changed';
    case 'CANNOT_EXECUTE_FLOW_TRIGGER': case 'FLOW_FAILED': return `The automation${flowName(message)} failed on this row, so it was not saved`;
    case 'UNKNOWN_EXCEPTION': return 'This row could not be saved because of a problem on the server';
    default: return message;
  }
}

function notA({ type }: FieldDef): string {
  switch (type) {
    case 'currency': case 'double': case 'int': case 'percent': return 'this is not a number';
    case 'date': return 'this is not a date';
    case 'datetime': return 'this is not a date and time';
    case 'time': return 'this is not a time';
    case 'boolean': return 'write Yes or No';
    default: return 'this value does not fit the field';
  }
}

function lengthLimit(message: string): string {
  const limit = /\(at most (\d+) characters\)$/.exec(message)?.[1];
  return limit ? ` (at most ${Number(limit).toLocaleString('en-US')} characters)` : '';
}

function flowName(message: string): string {
  const name = /the automation “([^”]+)” failed/.exec(message)?.[1];
  return name ? ` "${name}"` : '';
}
