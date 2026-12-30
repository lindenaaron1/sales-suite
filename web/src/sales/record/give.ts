import { useCallback } from 'react';
import type { RecordView } from '../../../../packages/platform/src/api.js';
import type { ObjectDescribe, RecordValues } from '../../../../packages/platform/src/contracts.js';
import type { Allowed } from '../../lib/rights';
import { useAllowed, useSession } from '../api/context';
import { isOwner } from '../fields/kinds';

type Owned = Pick<RecordView, 'values' | 'access'>;

/**
 * Whether "Change Owner" is there for a record. One's own records may be given to anybody; those of others only with the
 * right to give them away. A list may not know the owner of a row: then the button is there, and the server decides.
 */
export function mayGive(allowed: Pick<Allowed, 'team' | 'program'>, me: string, { values, access }: Owned): boolean {
  if (!allowed.team || !access.edit) return false;
  return allowed.program.transfer || values['OwnerId'] === undefined || values['OwnerId'] === me;
}
export function useMayGive(): (record: Owned) => boolean {
  const allowed = useAllowed();
  const { user } = useSession();
  return useCallback((record) => mayGive(allowed, user.id, record), [allowed, user.id]);
}

/** Details of another record have no owner of their own. */
export const hasOwner = (describe: Pick<ObjectDescribe, 'fields'> | null | undefined): boolean => describe?.fields.some((f) => f.name === 'OwnerId') === true;

/**
 * The start of a new record without its usual owner. In a team only an owner whom the person chose is sent: otherwise the
 * server decides, who may also give a new lead to the next person in turn. Whom a task or an event is assigned to stays.
 */
export function withoutUsualOwner(values: RecordValues, object: string, me: string): RecordValues {
  if (values['OwnerId'] !== me || !isOwner({ name: object }, { name: 'OwnerId' })) return values;
  const { OwnerId: _, ...rest } = values;
  return rest;
}
