import type { RecordView, SessionView } from '../../../../packages/platform/src/api.js';
import type { FieldDef, FieldType, ObjectDescribe } from '../../../../packages/platform/src/contracts.js';
import { partsOfField } from './draft';

export type ShownType = Exclude<FieldType, 'formula' | 'rollup'>;
export const typeOf = (field: Pick<FieldDef, 'type' | 'resultType'>): ShownType => (field.resultType ?? field.type) as ShownType;

const NEVER = new Set<FieldType>(['id', 'formula', 'rollup', 'autonumber']);

/** Every object has them, and no list, filter or chart offers them. */
const INNER = new Set(['IsDeleted', 'SystemModstamp']);
export const isInner = (field: Pick<FieldDef, 'name'>): boolean => INNER.has(field.name);

/** An owner is changed in the Change Owner window, never in a form; whom a task or an event is assigned to is an ordinary field. */
export const isOwner = (describe: Pick<ObjectDescribe, 'name'>, field: Pick<FieldDef, 'name'>): boolean => field.name === 'OwnerId' && describe.name !== 'Task' && describe.name !== 'Event';

/** Whether a person may type into it. A compound field may be typed into when one of its parts may. */
export function mayEdit(describe: ObjectDescribe, field: FieldDef, isNew = false): boolean {
  if (NEVER.has(field.type) || field.computedBy) return false;
  if (field.type === 'name' || field.type === 'address' || field.type === 'location') {
    return partsOfField(field).some((p) => {
      const part = describe.fields.find((f) => f.name === p);
      return part !== undefined && (isNew ? part.createable : part.updateable);
    });
  }
  return isNew ? field.createable : field.updateable;
}

/** `Owner.Alias` -> the field it ends in, when the first step is one of this object's lookups; the label is the lookup's. */
export function lookupStep(describe: ObjectDescribe, path: string): FieldDef | undefined {
  const step = path.split('.')[0];
  return describe.fields.find((f) => f.relationshipName === step);
}

export function labelOf(describe: ObjectDescribe | null | undefined, path: string): string {
  if (!describe) return path;
  const field = describe.fields.find((f) => f.name === path);
  if (field) return field.label;
  const step = path.includes('.') ? lookupStep(describe, path) : undefined;
  if (step) return path.endsWith('.Name') ? step.label : `${step.label} ${path.slice(path.lastIndexOf('.') + 1).replace(/__c$/, '').replaceAll('_', ' ')}`;
  return path.replace(/__c$/, '').replaceAll('_', ' ');
}

/** What was ticked on the record, or on the one a path leads to: `Contact.Email` asks `Contact.HasOptedOutOfEmail`. */
const says = (values: RecordView['values'], path: string, flag: string): boolean => values[`${path.slice(0, path.lastIndexOf('.') + 1)}${flag}`] === true;

/** False when what was read says no. The server refuses an e-mail to somebody who opted out in any case. */
export const mayMail = ({ values }: Pick<RecordView, 'values'>, path: string): boolean => !says(values, path, 'HasOptedOutOfEmail');

export const objectOfId = (session: Pick<SessionView, 'objects'>, id: string): string | undefined => session.objects.find((o) => o.keyPrefix === id.slice(0, 3))?.name;
