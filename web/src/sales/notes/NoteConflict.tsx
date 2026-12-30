import type { NoteView } from '../../../../packages/platform/src/notes-api.js';
import { Button, InlineAlert } from '../../ui';

/** What a save of a note is compared with. */
export const savedValues = (note: NoteView) => ({ Title: note.title, Body: note.body, LastModifiedDate: note.modifiedAt });

export interface NoteConflictProps { readonly onKeep: () => void; readonly onOpen: () => void }
/** Two windows wrote in the same note: the person chooses, and until then the text that was typed stays in the boxes. */
export const NoteConflict = ({ onKeep, onOpen }: NoteConflictProps) => (
  <InlineAlert variant="warning">
    This note was changed somewhere else while you were writing. What you wrote is still here, but it isn&apos;t saved.{' '}
    <Button variant="base" onClick={onKeep}>Keep Mine</Button>{' '}
    <Button variant="base" onClick={onOpen}>Open the New Text</Button>
  </InlineAlert>
);
