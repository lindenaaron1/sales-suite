import { useEffect, useRef, useState } from 'react';
import type { NoteList } from '../../../../packages/platform/src/notes-api.js';
import { Button, formatDateTime, useArea } from '../../ui';
import type { UtilityItem } from '../../app-builder/apps/body';
import { useChanges, useLoad, useObject } from '../api/context';
import { RecentRecords } from '../components/home';
import { ListTable } from '../lists/ListTable';
import { useList } from '../lists/use-list';
import { useLinks } from '../nav/context';
import { useNoteCalls } from '../notes/calls';
import { NoteEditor, UNTITLED } from '../notes/NoteEditor';
import { Answer, Failed } from '../ui/Stencil';

const textOf = ({ properties }: UtilityItem, name: string): string => { const value = properties?.[name]; return typeof value === 'string' ? value : ''; };
const PAGE = 50;

export function RecentPanel({ item }: { readonly item: UtilityItem }) {
  const objects = item.properties?.['entityNames'] ?? [];
  return <RecentRecords title={null} objects={typeof objects === 'string' ? [objects] : objects} rows={Number(textOf(item, 'pageSize')) || 10} />;
}

export function ListPanel({ item }: { readonly item: UtilityItem }) {
  const links = useLinks();
  const object = textOf(item, 'entityName');
  const name = textOf(item, 'filterName').replace(`${object}.`, '');
  const def = useObject(object);
  const list = useList(object, def && name ? name : null, PAGE);
  if (!def) return <p className="dl-none dl-pad">You don&apos;t have access to this list.</p>;
  const { result } = list;
  return (
    <div className="dl-panel-list">
      <div className="dl-panel-head">
        <span className="dl-none">{result && (result.total === 1 ? '1 item' : `${result.total} items`)}</span>
        <a href={links.list(object, name)}>Open {result?.list.label ?? def.labelPlural}</a>
      </div>
      {list.error && <Failed of={list} />}
      <ListTable list={list} object={object} label={result?.list.label ?? def.labelPlural} rowNumbers={false} inlineEdit={false} empty={<p className="dl-none dl-pad">No items to display.</p>} />
    </div>
  );
}

const LISTS: readonly (readonly [NoteList, string])[] = [['recent', 'Recently Viewed'], ['all', 'All Notes']];

export function NotesPanel() {
  const calls = useNoteCalls();
  const { timeZone } = useArea();
  const [list, setList] = useState<NoteList>('recent');
  const [opened, setOpened] = useState<{ readonly id: string | null } | null>(null);
  const saves = useRef(new Map<string, Promise<void>>());
  const notes = useLoad(list, () => calls.list(list));
  useChanges([{ object: 'Note', id: '*' }], notes.reload);
  /** Notes that were in the list: one that leaves it was deleted. */
  const listed = useRef(new Set<string>());
  useEffect(() => {
    if (!notes.data) return;
    const ids = new Set(notes.data.map((n) => n.id));
    setOpened((now) => (now?.id && listed.current.has(now.id) && !ids.has(now.id) ? null : now));
    listed.current = ids;
  }, [notes.data]);
  if (opened) {
    return (
      <div className="dl-panel-note">
        <div className="dl-panel-head"><Button variant="base" onClick={() => setOpened(null)}>Back to Notes</Button></div>
        <NoteEditor noteId={opened.id} saves={saves.current} onMade={() => undefined} />
      </div>
    );
  }
  return (
    <>
      <div className="dl-panel-head">
        <select className="slds-select" aria-label="Show notes" value={list} onChange={(e) => { listed.current = new Set(); setList(e.target.value as NoteList); }}>{LISTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
        <Button onClick={() => setOpened({ id: null })}>New</Button>
      </div>
      <Answer of={notes}>{(rows) => (rows.length ? (
        <ul className="dl-rows">
          {rows.map((n) => (
            <li key={n.id}>
              <button type="button" className="slds-button slds-text-link" onClick={() => setOpened({ id: n.id })}>{n.title || UNTITLED}</button>
              <div className="dl-none">{formatDateTime(n.modifiedAt, timeZone)}</div>
            </li>
          ))}
        </ul>
      ) : <p className="dl-none dl-pad">No notes here yet.</p>)}</Answer>
    </>
  );
}
