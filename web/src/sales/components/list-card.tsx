import { useState } from 'react';
import { flagOf, numberOf, textOf } from '../../../../packages/platform/src/page-engine/index.js';
import { ActionBar, Card, iconOr, InlineAlert, SearchInput } from '../../ui';
import { useObject } from '../api/context';
import { ListTable } from '../lists/ListTable';
import { useList } from '../lists/use-list';
import { useLinks } from '../nav/context';
import { usePage } from '../page/context';
import type { ComponentProps, DrawnComponent } from '../page/types';
import { useActions } from '../record/actions';
import { Failed } from '../ui/Stencil';

/** The "List View" component of a page: the first rows of one list. */
function ListCard({ component }: ComponentProps) {
  const { mode } = usePage();
  const links = useLinks();
  const { run } = useActions();
  const object = textOf(component, 'entityName');
  const name = textOf(component, 'filterName').replace(`${object}.`, '');
  const def = useObject(object);
  const list = useList(object, object && name ? name : null, numberOf(component, 'pageSize') || 3);
  const [text, setText] = useState('');
  if (!object || !name) return <Card title="List View" icon="standard:lead_list"><InlineAlert>Choose an object and a list view.</InlineAlert></Card>;
  const { result } = list;
  // The card shows its first rows only; the rest is on the list's own page.
  const shown = { ...list, more: () => undefined };
  return (
    <Card flush title={result?.list.label ?? def?.labelPlural ?? object} href={links.list(object, name)} icon={iconOr(def?.icon ?? '')} footer={<a href={links.list(object, name)}>View All</a>}
      actions={!flagOf(component, 'hideActionBar') && result && result.buttons.length > 0 && <ActionBar label={`${def?.labelPlural ?? object} actions`} visible={3} actions={result.buttons.map((a) => ({ id: a.name, label: a.label, onSelect: () => run(a, { object, ids: [] }) }))} />}>
      {!flagOf(component, 'hideSearchBar') && <div className="dl-pad"><SearchInput label="Search this list..." placeholder="Search this list..." value={text} onChange={(t) => { setText(t); if (!t) list.setSearch(''); }} onSearch={(t) => list.setSearch(t.trim())} /></div>}
      {list.error && <Failed of={list} />}
      <ListTable list={shown} object={object} label={result?.list.label ?? object} rowNumbers={false} inlineEdit={mode === 'run' && flagOf(component, 'enableInlineEdit')} empty={<p className="dl-none dl-pad">No items to display.</p>} />
    </Card>
  );
}

export const LIST_CARD: DrawnComponent = { name: 'flexipage:filterListCard', draw: ListCard };
