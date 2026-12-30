import { useEffect, useRef, useState } from 'react';
import type { NoteList } from '../../../../packages/platform/src/notes-api.js';
import { useAskToLeave } from '../../lib/unsaved';
import { Button, formatDateTime, Illustration, ListHeader, SplitView, useArea } from '../../ui';
import { useChanges, useLoad, useSession } from '../api/context';
import { tabLabel } from '../nav/tabs';
import { usePageTitle } from '../shell/title';
import { Failed } from '../ui/Stencil';
import { useNoteCalls } from './calls';
import { NoteEditor, UNTITLED } from './NoteEditor';

const LISTS: Readonly<Record<NoteList, string>> = { recent: 'Recently Viewed', all: 'All Notes' };

/** How long another note waits for the save of this one. */
const LONGEST_WAIT = 3000;

/** `key` stays when a new note gets its id, so that the editor keeps the caret. */
interface Opened { readonly key: string; readonly id: string | null }

export function NotesPage() {
  const calls = useNoteCalls();
  const { timeZone } = useArea();
  const setTitle = usePageTitle();
  const title = tabLabel(useSession(), 'standard-Note', 'Notes');
  useEffect(() => { setTitle({ title, object: 'Note' }); }, [setTitle, title]);
  const [wide, setWide] = useState(true);
  const [list, setList] = useState<NoteList>('recent');
  const [opened, setOpened] = useState<Opened | null>(null);
  const turn = useRef(0);
  const saves = useRef(new Map<string, Promise<void>>());
  const flushing = useRef<() => Promise<void>>(() => Promise.resolve());
  const ask = useAskToLeave();
  /** Saves the open note first, and asks when that was refused. */
  const away = (then: () => void): void => void Promise.race([flushing.current(), new Promise((go) => { setTimeout(go, LONGEST_WAIT); })]).then(() => ask(then));
  /** Notes that were in a list: one that leaves it was deleted. */
  const listed = useRef(new Set<string>());
  const notes = useLoad(list, () => calls.list(list));
  useChanges([{ object: 'Note', id: '*' }], notes.reload);
  useEffect(() => {
    if (!notes.data) return;
    const ids = new Set(notes.data.map((n) => n.id));
    turn.current += 1;
    const empty = `new-${turn.current}`;
    setOpened((now) => {
      if (now && (now.id === null || ids.has(now.id) || !listed.current.has(now.id))) return now;
      const [first] = notes.data!;
      // With no note in the list an empty one opens, to write in.
      return first ? { key: first.id, id: first.id } : { key: empty, id: null };
    });
    listed.current = ids;
  }, [notes.data]);
  const change = (next: NoteList): void => away(() => {
    listed.current = new Set();
    setOpened(null);
    setList(next);
  });
  return (
    <div className="dl-list">
      <ListHeader icon="standard:note" objectLabel="Notes" title={LISTS[list]} status={notes.data && (notes.data.length === 1 ? '1 item' : `${notes.data.length} items`)}
        lists={(Object.keys(LISTS) as NoteList[]).map((id) => ({ id, label: LISTS[id], checked: id === list, onSelect: () => change(id) }))}
        actions={<Button onClick={() => away(() => { turn.current += 1; setOpened({ key: `new-${turn.current}`, id: null }); })}>New</Button>} />
      <SplitView label="Notes" open={wide} onOpenChange={setWide} loading={notes.loading && !notes.data} selected={opened?.id ?? null} onSelect={(id) => { if (id !== opened?.id) away(() => setOpened({ key: id, id })); }}
        rows={(notes.data ?? []).map((n) => ({ id: n.id, title: n.title || UNTITLED, line: n.line, bottomRight: formatDateTime(n.modifiedAt, timeZone) }))}>
        {notes.error && <Failed of={notes} />}
        {opened
          ? <NoteEditor key={opened.key} noteId={opened.id} saves={saves.current} flushing={flushing} onMade={(id) => setOpened((o) => (o?.key === opened.key ? { ...o, id } : o))} />
          : notes.data && <div className="slds-card dl-list-none"><Illustration title="No note is open.">Choose a note, or make a new one.</Illustration></div>}
      </SplitView>
    </div>
  );
}
