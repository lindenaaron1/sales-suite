import { useState } from 'react';
import { Button } from '../../ui';
import { useCrm, useLoad, useObject } from '../api/context';
import { hasButton, type RelatedButtonsProps } from '../shell/extensions';
import { AddListMembersWindow } from './AddListMembersWindow';

/** Members of an actionable list: they are found by name, not typed in as a new record. */
export function MemberButtons({ list: shown, parent }: RelatedButtonsProps) {
  const crm = useCrm();
  const [open, setOpen] = useState(false);
  const list = useLoad(parent.id, () => crm.record('ActionableList', parent.id));
  const object = String(list.data?.values['ObjectName'] ?? '');
  const def = useObject(object);
  if (!def || !list.data || !hasButton(shown, 'AddMembers')) return null;
  return (
    <>
      <Button disabled={!list.data.access.edit} onClick={() => setOpen(true)}>Add {def.labelPlural}</Button>
      {open && <AddListMembersWindow listId={parent.id} def={def} onClose={() => setOpen(false)} />}
    </>
  );
}
