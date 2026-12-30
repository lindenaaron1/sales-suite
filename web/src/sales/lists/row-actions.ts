import { useCallback } from 'react';
import type { RecordView } from '../../../../packages/platform/src/api.js';
import type { MenuEntry } from '../../ui';
import { objectNamed, useButtonText, useSession } from '../api/context';
import { useActions } from '../record/actions';
import { useMayGive } from '../record/give';

/** The menu at the end of a row: Edit, Delete, Edit Labels, and in a team Change Owner. `owned`: the records have owners. */
export function useRowActions(owned = false): (record: RecordView) => readonly MenuEntry[] {
  const session = useSession();
  const words = useButtonText();
  const { edit, remove, labels, owner } = useActions();
  const mayGive = useMayGive();
  return useCallback((r) => [
    { id: 'edit', label: words('Edit'), disabled: !r.access.edit, onSelect: () => edit(r.object, r.id) },
    { id: 'delete', label: words('Delete'), disabled: !r.access.delete, onSelect: () => remove(r.object, r.id, r.display[objectNamed(session, r.object)?.nameField ?? 'Name'] ?? '') },
    { id: 'labels', label: words('EditLabels'), onSelect: () => labels(r.object, [r.id]) },
    ...(owned && mayGive(r) ? [{ id: 'owner', label: 'Change Owner', onSelect: () => owner(r.object, [r.id]) }] : []),
  ], [session, words, edit, remove, labels, owner, mayGive, owned]);
}
