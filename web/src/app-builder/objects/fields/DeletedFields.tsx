import type { ObjectDef } from '../../engine';
import { ERASED_LATER } from '../../designs/names';
import { DeletedList } from '../DeletedList';

export function DeletedFields({ object, onClose }: { readonly object: ObjectDef; readonly onClose: () => void }) {
  return (
    <DeletedList title={`${object.label} Deleted Fields`} intro={`Deleted fields are kept with their values. ${ERASED_LATER}`} empty="No deleted fields." query={`kind=field&object=${encodeURIComponent(object.name)}`} onClose={onClose}
      erase={{ title: 'Erase Custom Field', question: (label) => `Are you sure you want to erase "${label}" and every value in it? This can't be undone.` }}
      said={{ back: (label) => `The field "${label}" is back, with its values.`, backMore: '', erased: (label) => `The field "${label}" was erased.` }} />
  );
}
