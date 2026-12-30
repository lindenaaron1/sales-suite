import type { RecordView } from '../../../../packages/platform/src/api.js';
import type { RecordValues } from '../../../../packages/platform/src/contracts.js';
import { isConflict } from '../api/client';
import { sameValue } from '../fields/draft';

/** Jobs save a lead often, so the record can be newer once more by the second try. */
const TRIES = 3;

/**
 * Saves with the record's own time stamp. When the record was saved meanwhile, it is read again: the save goes on if nobody
 * touched the fields it holds, or if they hold the wanted values already. Otherwise the server's refusal stands.
 */
export async function saveUnlessChanged<T>(
  before: RecordValues, wanted: RecordValues, save: (lastModified: string | undefined) => Promise<T>, read: (fields: readonly string[]) => Promise<Pick<RecordView, 'values'>>,
): Promise<T> {
  let at = before['LastModifiedDate'];
  for (let tries = 1; ; tries += 1) {
    try {
      return await save(typeof at === 'string' ? at : undefined);
    } catch (error) {
      if (!isConflict(error) || tries === TRIES) throw error;
      const { values: now } = await read([...Object.keys(wanted), 'LastModifiedDate']);
      if (Object.entries(wanted).some(([field, value]) => !sameValue(now[field], before[field]) && !sameValue(now[field], value))) throw error;
      at = now['LastModifiedDate'];
    }
  }
}
