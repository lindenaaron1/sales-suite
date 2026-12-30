import { useState } from 'react';
import type { NoteView } from '../../../../packages/platform/src/notes-api.js';
import { Button, cx, formatDateTime, InlineAlert, Modal, useArea } from '../../ui';
import { messageOf } from '../api/client';
import { useLoad } from '../api/context';
import { Answer } from '../ui/Stencil';
import { useNoteCalls } from './calls';
import { NoteText } from './NoteBody';

export interface VersionsWindowProps { readonly note: NoteView; readonly onClose: () => void; readonly onRestored: (note: NoteView) => void }

/** What the note said after each stretch of writing, newest first. */
export function VersionsWindow({ note, onClose, onRestored }: VersionsWindowProps) {
  const calls = useNoteCalls();
  const { timeZone } = useArea();
  const versions = useLoad(note.id, () => calls.versions(note.id));
  const [picked, setPicked] = useState<string | null>(null);
  const newest = versions.data?.[0]?.id ?? null;
  const at = picked ?? newest;
  const version = useLoad(at && `${note.id}/${at}`, () => calls.version(note.id, at!));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const restore = async (): Promise<void> => {
    setBusy(true);
    try {
      onRestored(await calls.restore(note.id, at!));
      onClose();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <Modal title="Version History" size="medium" onClose={onClose}
      footer={<><Button onClick={onClose}>Close</Button><Button variant="brand" disabled={busy || !version.data || at === newest} onClick={() => void restore()}>Restore</Button></>}>
      {error && <InlineAlert variant="error">{error}</InlineAlert>}
      <Answer of={versions}>{(all) => (all.length === 0 ? <p className="dl-none">This note has no earlier versions.</p> : (
        <div className="dl-note-versions">
          <ul aria-label="Versions">
            {all.map((v, i) => (
              <li key={v.id}><button type="button" className={cx(v.id === at && 'dl-note-version_on')} aria-current={v.id === at || undefined} onClick={() => setPicked(v.id)}>
                <span>{formatDateTime(v.at, timeZone)}</span><span className="dl-none">{v.by}{i === 0 && ' • Current version'}</span>
              </button></li>
            ))}
          </ul>
          <div><Answer of={version}>{({ title, body }) => <><h3>{title}</h3><NoteText html={body} /></>}</Answer></div>
        </div>
      ))}</Answer>
    </Modal>
  );
}
