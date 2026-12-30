import { useCallback, useMemo, useState } from 'react';
import { scopeWords, type ListBody } from '../../sales/lists/body';
import { Combobox, type Column } from '../../ui';
import { DesignTable } from '../designs/DesignTable';
import { partName } from '../designs/names';
import type { Design } from '../engine';
import { useDescribe, useDesigns, useSession } from '../frame/context';
import { Frame } from '../frame/Frame';
import { useGo } from '../frame/leave';
import { pathTo } from '../frame/routes';
import { useGoSaved, useObjectLabels } from '../objects/shared';
import { DeleteListWindow, NewListWindow, RenameListWindow, type ListDesign } from './Windows';

const objectOf = (list: Pick<Design, 'name'>): string => list.name.slice(0, list.name.indexOf('.'));
/** "Recently Viewed" comes from what each person opened, so it can't be changed. */
export const isRecent = (list: Pick<ListDesign, 'body'>): boolean => list.body.filterScope === 'RecentlyViewed';

type Asked = { readonly what: 'clone' | 'rename' | 'delete'; readonly list: ListDesign; readonly reload: () => void };

/** Every list view, of one object or of all of them. */
export function Lists({ object }: { readonly object: string | null }) {
  const go = useGo();
  const goSaved = useGoSaved();
  const { objects } = useSession();
  const labelOf = useObjectLabels();
  const describe = useDescribe(object);
  const all = useDesigns<ListBody>('listView', null);
  const [making, setMaking] = useState(false);
  const [asked, setAsked] = useState<Asked | null>(null);
  const known = useMemo(() => new Set((all.data ?? []).map(objectOf)), [all.data]);
  const choices = objects.filter((o) => known.has(o.name) || o.name.endsWith('__c') || o.name === object).map((o) => ({ value: o.name, label: o.label })).sort((a, b) => a.label.localeCompare(b.label));
  const columns: Column<Design<ListBody>>[] = [
    ...(object ? [] : [{ id: 'object', label: 'Object', sortable: true, noMenu: true, width: 110, text: (d: ListDesign) => labelOf(objectOf(d)), render: (d: ListDesign) => labelOf(objectOf(d)) }]),
    { id: 'filter', label: 'Filter by Owner', noMenu: true, width: 130, text: (d) => scopeWords(d.body, objects.find((o) => o.name === objectOf(d))?.labelPlural ?? 'records'), render: (d) => scopeWords(d.body, objects.find((o) => o.name === objectOf(d))?.labelPlural ?? 'records') },
  ];
  const actions = useCallback((list: ListDesign, reload: () => void) => {
    const entry = (what: Asked['what'], label: string, disabled = false) => ({ id: `list-${what}`, label, disabled, onSelect: () => setAsked({ what, list, reload }) });
    const fixed = isRecent(list) || list.locked;
    return [entry('clone', 'Clone', isRecent(list)), entry('rename', 'Rename', fixed), entry('delete', 'Delete', fixed)];
  }, []);
  const done = (): void => { asked?.reload(); all.reload(); setAsked(null); };
  const openMade = (made: Pick<Design, 'name'>): void => goSaved(pathTo('list-views', objectOf(made), partName(made.name)));
  return (
    <Frame section="list-views">
      <DesignTable<ListBody> key={object ?? 'all'} kind="listView" object={object} title="List Views" columns={columns} onNew={object ? () => setMaking(true) : undefined} fixed={{ clone: true, rename: true, remove: true }} actions={actions}
        intro={(
          <div className="lv-choose">
            <Combobox label="Object" noneOption="All objects" placeholder="All objects" searchable options={choices} value={object} onChange={(o) => go(o ? pathTo('list-views', o) : pathTo('list-views'))} />
            {object ? null : <p className="lb-weak">Choose an object to make a new list view.</p>}
          </div>
        )} />
      {making && object ? <NewListWindow object={object} describe={describe} from={all.data?.find((l) => objectOf(l) === object) ?? null} onClose={() => setMaking(false)} onDone={openMade} /> : null}
      {asked?.what === 'clone' ? <NewListWindow clone object={objectOf(asked.list)} describe={null} from={asked.list} onClose={() => setAsked(null)} onDone={openMade} /> : null}
      {asked?.what === 'rename' ? <RenameListWindow list={asked.list} onClose={() => setAsked(null)} onDone={done} /> : null}
      {asked?.what === 'delete' ? <DeleteListWindow list={asked.list} onClose={() => setAsked(null)} onDone={done} /> : null}
    </Frame>
  );
}
