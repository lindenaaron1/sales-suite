import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { RecordValues } from '../../../../packages/platform/src/contracts.js';
import type { NoteView } from '../../../../packages/platform/src/notes-api.js';
import { useServerBack } from '../../lib/design-changes';
import { useOnItsWay, useUnsaved } from '../../lib/unsaved';
import { Button, Checkbox, InlineAlert, Input, useToast } from '../../ui';
import { isConflict, messageOf } from '../api/client';
import { fieldNamed, useFormCrm, useDescribe, useLoad, useTellChanges } from '../api/context';
import { RecordLookup } from '../fields/FieldInput';
import { useLinks } from '../nav/context';
import { useActions } from '../record/actions';
import { saveUnlessChanged } from '../record/unless-changed';
import { Failed, Stencil } from '../ui/Stencil';
import { useNoteCalls } from './calls';
import { NoteBody } from './NoteBody';
import { NoteConflict, savedValues } from './NoteConflict';
import { VersionsWindow } from './VersionsWindow';

const WAIT = 800;
export const UNTITLED = 'Untitled Note';

export interface NoteEditorProps {
  /** Null for a new note: it is made with the first word that is typed. */
  readonly noteId: string | null;
  readonly onMade: (id: string) => void;
  /** The saves still on their way, by note: a note opened again waits for its own. */
  readonly saves: Map<string, Promise<void>>;
  /** Gets how to save what was typed last, to call before another note takes this one's place. */
  readonly flushing?: RefObject<() => Promise<void>>;
}

export function NoteEditor({ noteId, onMade, saves, flushing }: NoteEditorProps) {
  const { open } = useNoteCalls();
  // A new note gets its id while it is written; it is not loaded then.
  const [first] = useState(noteId);
  const note = useLoad(first, async () => {
    await saves.get(first!);
    return open(first!);
  });
  if (first && !note.data) return <div className="slds-card dl-note-page">{note.error ? <Failed of={note} /> : <Stencil rows={6} />}</div>;
  return <OpenNote start={note.data} onMade={onMade} saves={saves} flushing={flushing} />;
}

function OpenNote({ start, onMade, saves, flushing }: Omit<NoteEditorProps, 'noteId'> & { readonly start: NoteView | null }) {
  const crm = useFormCrm();
  const calls = useNoteCalls();
  const tell = useTellChanges();
  const links = useLinks();
  const { remove } = useActions();
  const describe = useDescribe('Note');
  const parentField = fieldNamed(describe, 'ParentId');
  // Only in a team: where one person works alone the field is hidden, and there is nobody to keep a note from.
  const privateField = fieldNamed(describe, 'IsPrivate');
  const ownerField = fieldNamed(describe, 'OwnerId');
  const [note, setNote] = useState(start);
  const [isPrivate, setPrivate] = useState(start?.isPrivate ?? false);
  const [sharing, setSharing] = useState(false);
  const [title, setTitle] = useState(start && start.title !== UNTITLED ? start.title : '');
  const [body, setBody] = useState(start?.body ?? '');
  const [relating, setRelating] = useState(false);
  const [versions, setVersions] = useState(false);
  const [state, setState] = useState<'saved' | 'saving' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [typed, setTyped] = useState(false);
  /** The last save was refused: what was typed stands only here. */
  const [refused, setRefused] = useState(false);
  const saved = useUnsaved(refused);
  useOnItsWay(typed);
  const toast = useToast();
  /** The note as this window last read or saved it. */
  const base = useRef<RecordValues>(start ? savedValues(start) : {});
  const alive = useRef(true);
  const id = useRef(start?.id ?? null);
  const waiting = useRef<RecordValues>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // One save at a time: a second one while a new note is being made would make it twice.
  const line = useRef<Promise<void>>(Promise.resolve());
  const made = useRef(onMade);
  made.current = onMade;

  const save = useCallback(async (): Promise<void> => {
    const values = waiting.current;
    if (!Object.keys(values).length) return;
    waiting.current = {};
    setState('saving');
    try {
      if (id.current) {
        const noteId = id.current;
        const now = await saveUnlessChanged(
          base.current, values,
          (lastModified) => crm.update('Note', noteId, { values, ...(lastModified && { lastModified }) }),
          (fields) => crm.record('Note', noteId, fields),
        );
        base.current = { ...base.current, ...now.values };
      } else {
        id.current = (await crm.create('Note', { values: { Title: UNTITLED, ...values } })).id;
        made.current(id.current);
        const now = await calls.open(id.current);
        base.current = savedValues(now);
        setNote(now);
      }
      setState('saved');
      setError(null);
      setConflict(false);
      if (Object.keys(waiting.current).length === 0) { saved(); setRefused(false); setTyped(false); }
      tell([{ object: 'Note', id: id.current }]);
    } catch (e) {
      waiting.current = { ...values, ...waiting.current };
      if (!alive.current) return toast({ variant: 'error', title: `The last changes of the note "${String(waiting.current['Title'] ?? base.current['Title'] ?? UNTITLED)}" could not be saved. ${messageOf(e)}` });
      // At once: who waits for this save asks next whether something would be lost.
      flushSync(() => {
        setState(null);
        setConflict(isConflict(e));
        setError(isConflict(e) ? null : messageOf(e));
        setRefused(true);
      });
    }
    return undefined;
  }, [crm, calls, tell, saved, toast]);
  const flush = useCallback((): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    line.current = line.current.then(save);
    if (id.current) saves.set(id.current, line.current);
    return line.current;
  }, [save, saves]);
  // What was typed last is kept when another note is opened or the page is left.
  useEffect(() => {
    alive.current = true;
    if (flushing) flushing.current = flush;
    return () => {
      alive.current = false;
      if (flushing) flushing.current = () => Promise.resolve();
      void flush();
    };
  }, [flush, flushing]);
  useServerBack(() => { if (refused && !conflict) void flush(); });

  const put = (values: RecordValues): void => {
    waiting.current = { ...waiting.current, ...values };
    setTyped(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), WAIT);
  };
  /** Everything typed is saved, and a note that is not there yet is made. */
  const noteNow = async (): Promise<string> => {
    if (!id.current) waiting.current = { Title: UNTITLED, ...waiting.current };
    await flush();
    if (!id.current || Object.keys(waiting.current).length) throw new Error('The note could not be saved. Try again.');
    return id.current;
  };
  const after = (next: NoteView): void => {
    // Where the note is and whom it is shared with is no change of its text: the next save goes on from this newer time.
    if (next.title === base.current['Title'] && next.body === base.current['Body'] && next.isPrivate === note?.isPrivate) base.current = { ...base.current, LastModifiedDate: next.modifiedAt };
    setNote(next);
    tell([{ object: 'Note', id: next.id }]);
  };
  const attempt = async (work: () => Promise<void>): Promise<void> => {
    try {
      await work();
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    }
  };
  const putOn = (change: (ids: readonly string[]) => readonly string[]): Promise<void> => attempt(async () => {
    const saved = await noteNow();
    after(await calls.putOn(saved, change(note?.records.map((r) => r.id) ?? [])));
    setRelating(false);
  });
  const share = (change: (people: NoteView['shares']) => NoteView['shares']): Promise<void> => attempt(async () => {
    const saved = await noteNow();
    after(await calls.share(saved, change(note?.shares ?? [])));
    setSharing(false);
  });
  const openVersions = (): Promise<void> => attempt(async () => {
    setNote(await calls.open(await noteNow()));
    setVersions(true);
  });

  const show = (next: NoteView): void => {
    after(next);
    base.current = savedValues(next);
    setTitle(next.title === UNTITLED ? '' : next.title);
    setBody(next.body);
    setPrivate(next.isPrivate);
  };
  const keepMine = (): Promise<void> => attempt(async () => {
    base.current = savedValues(await calls.open(id.current!));
    await flush();
  });
  const openNew = (): Promise<void> => attempt(async () => {
    const next = await calls.open(id.current!);
    waiting.current = {};
    setConflict(false);
    setRefused(false);
    setTyped(false);
    show(next);
  });

  const records = note?.records ?? [];
  // A note that is not there yet is the writer's own.
  const mayEdit = !note || note.mayEdit;
  const mine = !note || note.mine;
  // Where it is and whether it stays: as the server says, not for somebody it was only shared with.
  const mayMove = !note || note.mayMove;
  const shares = privateField && mine ? note?.shares ?? [] : [];
  return (
    <div className="slds-card dl-note-page">
      {error && <InlineAlert variant="error">{error} {Object.keys(waiting.current).length > 0 && <Button variant="base" onClick={() => void flush()}>Try again</Button>}</InlineAlert>}
      {conflict && <NoteConflict onKeep={() => void keepMine()} onOpen={() => void openNew()} />}
      <div className="dl-note-head">
        <Input label="Title" placeholder={UNTITLED} value={title} maxLength={80} disabled={!mayEdit} onChange={(t) => { setTitle(t); put({ Title: t.trim() || UNTITLED }); }} />
      </div>
      <NoteBody value={body} noteId={noteNow} disabled={!mayEdit} onChange={(html) => { setBody(html); put({ Body: html }); }} />
      {privateField && note && !mine && <p className="dl-none">Written by {note.writer}. {mayEdit ? 'You can change it.' : 'You can read it.'}</p>}
      {records.length > 0 && (
        <div className="dl-row-line">
          <span className="dl-none">Related to</span>
          <ul className="dl-note-records" aria-label="Related to">
            {records.map((r) => <li key={r.id}><a href={links.record(r.object, r.id)}>{r.name || 'Open the record'}</a>{mayMove && <Button variant="base" aria-label={`Remove ${r.name}`} onClick={() => void putOn((ids) => ids.filter((x) => x !== r.id))}>Remove</Button>}</li>)}
          </ul>
        </div>
      )}
      {relating && parentField && <RecordLookup object="Note" field={parentField} label="Add to Records" value={null} name="" onChange={(to) => { if (to) void putOn((ids) => [...ids, to]); }} />}
      {privateField && mine && (
        <div className="dl-row-line">
          <Checkbox label={privateField.label} checked={isPrivate} onChange={(on) => { setPrivate(on); put({ IsPrivate: on }); }} />
          {privateField.helpText && <span className="dl-none">{privateField.helpText}</span>}
        </div>
      )}
      {shares.length > 0 && (
        <div className="dl-row-line">
          <span className="dl-none">Shared with</span>
          <ul className="dl-note-records" aria-label="Shared with">
            {shares.map((s) => (
              <li key={s.id}>
                <Checkbox label={`${s.name} may change it`} checked={s.mayEdit} onChange={(on) => void share((people) => people.map((p) => (p.id === s.id ? { ...p, mayEdit: on } : p)))} />
                <Button variant="base" aria-label={`Stop sharing with ${s.name}`} onClick={() => void share((people) => people.filter((p) => p.id !== s.id))}>Remove</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {sharing && ownerField && <RecordLookup object="Note" field={ownerField} label="Share With" value={null} name="" onChange={(to, name) => { if (to) void share((people) => [...people.filter((p) => p.id !== to), { id: to, name, mayEdit: false }]); }} />}
      <div className="dl-note-foot">
        <span className="dl-none" role="status">{state === 'saving' ? 'Saving...' : state === 'saved' ? 'Saved' : ''}</span>
        {note && <Button onClick={() => void openVersions()}>View Version History</Button>}
        {note?.mayDelete && <Button variant="text-destructive" onClick={() => remove('Note', note.id, title || UNTITLED)}>Delete</Button>}
        {mayMove && <Button onClick={() => setRelating(true)}>Add to Records</Button>}
        {privateField && mine && ownerField && <Button onClick={() => setSharing(true)}>Share</Button>}
      </div>
      {versions && note && <VersionsWindow note={note} onClose={() => setVersions(false)} onRestored={show} />}
    </div>
  );
}
