import type { SessionView } from '../../../../packages/platform/src/api.js';
import type { ObjectDescribe, RecordValues } from '../../../../packages/platform/src/contracts.js';
import type { Crm } from '../api/client';
import { objectNamed } from '../api/context';
import { objectOfId } from './kinds';

type Names = Readonly<Record<string, string>>;

/** The name of one record, by its id alone. */
export async function nameOfRecord(crm: Crm, session: SessionView, id: string): Promise<string> {
  if (id === session.user.id) return session.user.name;
  const object = objectOfId(session, id);
  const nameField = object && objectNamed(session, object)?.nameField;
  if (!object || !nameField) return '';
  return (await crm.record(object, id, [nameField]).catch(() => null))?.display[nameField] ?? '';
}

/** The words for lookups that come filled in, besides those already known. */
export async function namesFor(crm: Crm, session: SessionView, describe: ObjectDescribe, values: RecordValues, known: Names = {}): Promise<Names> {
  const unnamed = describe.fields.flatMap((f) => {
    const id = values[f.name];
    return f.type === 'reference' && typeof id === 'string' && id && !known[f.name] ? [{ field: f.name, id }] : [];
  });
  return { ...known, ...Object.fromEntries(await Promise.all(unnamed.map(async ({ field, id }) => [field, await nameOfRecord(crm, session, id)] as const))) };
}
