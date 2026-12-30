import { fieldNamed, useDescribe } from '../api/context';
import { NoteWindow } from '../components/notes';
import type { ActionWindowProps } from '../record/actions';

export function NewNoteAction({ object, ids, onClose }: ActionWindowProps) {
  const describe = useDescribe('Note');
  return describe && ids[0] ? <NoteWindow note={null} parent={{ object, id: ids[0] }} rich={fieldNamed(describe, 'Body')?.type === 'richtext'} onClose={onClose} /> : null;
}
