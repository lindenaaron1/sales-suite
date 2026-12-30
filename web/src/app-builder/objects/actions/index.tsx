import { useMemo, useState } from 'react';
import { Button, Card, DataTable, Icon, Illustration, ListHeader, SearchInput, Spinner, type Column, type MenuEntry, type Sort } from '../../../ui';
import { openPath, partName } from '../../designs/names';
import { CloneWindow, DeleteWindow, RenameWindow, VersionsWindow } from '../../designs/windows';
import { buttonTextName, type Design, type ObjectDef } from '../../engine';
import { useDesigns } from '../../frame/context';
import { useGo } from '../../frame/leave';
import { pathTo } from '../../frame/routes';
import { useActionChoices } from '../../pages/editor/preview';
import { Go } from '../shared';
import { actionTypeLabel, displayLabel, hasLayout, type ActionType } from './model';

export { ActionPage } from './ActionEditor';
export { ButtonPage } from './ButtonEditor';

interface Row {
  readonly id: string;
  readonly label: string;
  readonly name: string;
  readonly description: string;
  readonly type: string;
  readonly source: string;
  /** Null for the standard actions, which can't be changed. */
  readonly design: Design | null;
}
const text = (d: Design, key: string): string => (typeof d.body[key] === 'string' ? d.body[key] : '');
const rowOf = (d: Design): Row => ({
  id: `${d.kind} ${d.name}`, label: d.label, name: partName(d.name), description: text(d, 'description'), design: d,
  type: d.kind === 'button' ? displayLabel(text(d, 'displayType')) : actionTypeLabel(text(d, 'type')), source: d.kind === 'button' ? 'URL' : hasOwnLayout(d) ? 'Action Layout Editor' : 'Custom',
});
const hasOwnLayout = (d: Design): boolean => hasLayout(text(d, 'type') as ActionType);

const COLUMNS: readonly Column<Row>[] = [
  {
    id: 'label', label: 'Label', sortable: true, noMenu: true, width: 190, text: (r) => r.label,
    render: (r) => <span className="lb-name-cell">{r.design?.locked ? <Icon name="utility:lock" size="xx-small" title="Locked" /> : null}{r.design ? <Go to={openPath(r.design) ?? '#'}>{r.label}</Go> : r.label}</span>,
  },
  { id: 'name', label: 'Name', sortable: true, noMenu: true, width: 155, text: (r) => r.name, render: (r) => r.name },
  { id: 'description', label: 'Description', noMenu: true, width: 125, text: (r) => r.description, render: (r) => r.description },
  { id: 'type', label: 'Type', sortable: true, noMenu: true, width: 155, text: (r) => r.type, render: (r) => r.type },
  { id: 'source', label: 'Content Source', sortable: true, noMenu: true, width: 130, text: (r) => r.source, render: (r) => r.source },
];

/** "Buttons, Links, and Actions": the object's own and the standard ones in one list. */
export function ActionsPage({ object }: { readonly object: ObjectDef }) {
  const go = useGo();
  const actions = useDesigns('quickAction', object.name);
  const buttons = useDesigns('button', object.name);
  const choices = useActionChoices(object.name);
  const [find, setFind] = useState('');
  const [sort, setSort] = useState<Sort>({ column: 'label', direction: 'asc' });
  const [asked, setAsked] = useState<{ readonly what: 'clone' | 'rename' | 'delete' | 'versions'; readonly design: Design } | null>(null);
  const rows = useMemo(() => (actions.data && buttons.data ? [
    ...actions.data.map(rowOf), ...buttons.data.map(rowOf),
    ...choices.filter((c) => c.type === 'standard').map((c): Row => ({ id: `standard ${c.name}`, label: c.label, name: c.name, description: '', type: c.group.replace('Standard Actions', 'Standard Action').replace(/s$/, ''), source: 'Standard', design: null })),
  ] : null), [actions.data, buttons.data, choices]);
  const words = find.trim().toLowerCase();
  const column = COLUMNS.find((c) => c.id === sort.column)!;
  const shown = (rows ?? []).filter((r) => !words || [r.label, r.name, r.description, r.type].some((t) => t.toLowerCase().includes(words))).sort((a, b) => column.text!(a).localeCompare(column.text!(b)) * (sort.direction === 'asc' ? 1 : -1));
  const done = (): void => { setAsked(null); actions.reload(); buttons.reload(); };
  const rowActions = ({ design, name }: Row): MenuEntry[] => {
    if (!design) {
      const at = buttonTextName(name);
      return [at ? { id: 'words', label: 'Change its name', onSelect: () => go(pathTo('texts', 'text', at)) } : { id: 'standard', label: 'Its name is on the action it opens', disabled: true }];
    }
    const ask = (what: NonNullable<typeof asked>['what'], label: string, disabled = false): MenuEntry => ({ id: what, label, disabled, onSelect: () => setAsked({ what, design }) });
    return [{ id: 'open', label: design.locked ? 'View' : 'Edit', onSelect: () => go(openPath(design)!) }, ask('clone', 'Clone'), ask('rename', 'Rename', design.locked), ask('versions', 'Versions'), ask('delete', 'Delete', design.locked)];
  };
  const error = actions.error ?? buttons.error;
  return (
    <Card flush className="lb-list">
      <ListHeader title="Buttons, Links, and Actions" status={rows ? `${shown.length === rows.length ? '' : `${shown.length} of `}${rows.length} Items, Sorted by ${column.label}` : ''}
        actions={<><Button onClick={() => go(pathTo('objects', object.name, 'actions', 'new'))}>New Action</Button><Button onClick={() => go(pathTo('objects', object.name, 'buttons', 'new'))}>New Button or Link</Button></>}
        controls={<SearchInput label="Quick Find" placeholder="Quick Find" value={find} onChange={setFind} />} />
      {rows ? <DataTable label="Buttons, Links, and Actions" columns={COLUMNS} rows={shown} rowId={(r) => r.id} sort={sort} onSort={setSort} rowActions={rowActions} empty={<Illustration picture="none" title="No items match.">Try other words.</Illustration>} />
        : error ? <Illustration picture="none" title="This could not be opened." action={<Button onClick={done}>Try again</Button>}>{error}</Illustration> : <div className="lb-wait"><Spinner /></div>}
      {asked?.what === 'clone' ? <CloneWindow design={asked.design} onClose={() => setAsked(null)} onDone={done} /> : null}
      {asked?.what === 'rename' ? <RenameWindow design={asked.design} onClose={() => setAsked(null)} onDone={done} /> : null}
      {asked?.what === 'delete' ? <DeleteWindow design={asked.design} onClose={() => setAsked(null)} onDone={done} /> : null}
      {asked?.what === 'versions' ? <VersionsWindow design={asked.design} onClose={() => setAsked(null)} onRestored={done} /> : null}
    </Card>
  );
}
