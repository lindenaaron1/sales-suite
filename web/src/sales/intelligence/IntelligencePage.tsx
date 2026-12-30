import { useEffect, useMemo, useState } from 'react';
import type { ActionView } from '../../../../packages/platform/src/api.js';
import { ActionBar, Button, ButtonIcon, iconOr, ListHeader, MenuButton, useToast } from '../../ui';
import { useAllowed, useButtonText, useChanges, useCrm, useDescribeLoad, useLoad, useObject, useText } from '../api/context';
import { useNavigation } from '../nav/context';
import { useActions } from '../record/actions';
import { usePageTitle } from '../shell/title';
import { CardStencil, Failed } from '../ui/Stencil';
import { FilterStrip } from './FilterStrip';
import { metricLabel, Tiles } from './Tiles';
import { useView, type Asked } from './use-view';
import { ViewTable } from './ViewTable';

const CREATED_WORDS = 'Created Date';
const standard = (target: string, label: string): ActionView => ({ name: target, label, icon: null, type: 'standard', target, body: null });

export function IntelligencePage({ path }: { readonly path: string }) {
  const object = path.split('/')[1] ?? 'Lead';
  return <Page key={object} object={object} />;
}

function Page({ object }: { readonly object: string }) {
  const crm = useCrm();
  const buttonWords = useButtonText();
  const text = useText();
  const def = useObject(object);
  const described = useDescribeLoad(object);
  const describe = described.data;
  const lists = useLoad(`lists:${object}`, () => crm.lists(object));
  const toast = useToast();
  const { links, go } = useNavigation();
  const { run, owner } = useActions();
  const { may, team } = useAllowed();
  const setTitle = usePageTitle();
  const plural = def?.labelPlural ?? object;
  useEffect(() => { setTitle({ title: plural, object }); }, [setTitle, plural, object]);
  const [asked, setAsked] = useState<Asked>({ created: 'THIS_QUARTER', ownerId: null, important: false, metric: 'total', filters: [], sort: [] });
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState(true);
  const view = useView(object, asked);
  useChanges([{ object, id: '*' }, { object: 'Task', id: '*' }, { object: 'Event', id: '*' }], view.reload);
  const change = (next: Partial<Asked>): void => { setSelected([]); setAsked((a) => ({ ...a, ...next })); };
  const onTicked = (then: () => void) => (): void => {
    if (!selected.length) toast({ variant: 'error', title: 'Select at least one record and try again.' });
    else then();
  };
  const bulk = useMemo(() => ['AddToCampaign', 'SendEmail', 'AddToActionableList', 'AssignLabel']
    .filter((name) => object !== 'Account' || !['AddToCampaign', 'SendEmail'].includes(name)).map((name) => standard(name, buttonWords(name, 'list'))), [object, buttonWords]);
  if (!describe && described.error) return <Failed of={described} />;
  if (lists.error) return <Failed of={lists} />;
  const settings = lists.data?.settings.intelligence;
  if (!def || !describe || !settings) return <CardStencil rows={12} columns={5} />;
  const words = [`Filtered by ${asked.created === 'ALL' ? '' : `${CREATED_WORDS}, `}${metricLabel(text, asked.metric, plural)}`, ...(asked.important ? [`Important ${plural}`] : []), ...(asked.filters.length ? [`${asked.filters.length} more ${asked.filters.length === 1 ? 'filter' : 'filters'}`] : [])].join(', ');
  return (
    <div className="dl-list">
      <div className="slds-card dl-list-card">
        <ListHeader icon={iconOr(def.icon)} objectLabel={plural} title={`All ${plural}`}
          status={`${view.total === 1 ? '1 item' : `${view.total} items`} • ${words}`}
          actions={(
            <span className="slds-button-group" role="group" aria-label={`${plural} actions`}>
              {may(object, 'create') && <Button onClick={() => run(standard('New', buttonWords('New')), { object, ids: [], record: null })}>{buttonWords('New')}</Button>}
              <Button onClick={() => go(links.list(object))}>List View</Button>
              {may(object, 'import') && <MenuButton icon="utility:down" label="Show more actions" items={[{ id: 'import', label: buttonWords('Import'), onSelect: () => run(standard('Import', buttonWords('Import')), { object, ids: [], record: null }) }]} />}
            </span>
          )}
          controls={(
            <>
              <ActionBar label="Actions for the ticked rows" visible={3} actions={[
                ...bulk.map((a) => ({ id: a.name, label: a.label, onSelect: onTicked(() => run(a, { object, ids: selected, record: null })) })),
                ...(team && may(object, 'edit') ? [{ id: 'team-owner', label: 'Change Owner', onSelect: onTicked(() => owner(object, selected)) }] : []),
              ]} />
              <ButtonIcon icon="utility:refresh" label="Refresh" variant="border-filled" onClick={view.reload} />
              <ButtonIcon icon="utility:edit" label="Edit List" variant="border-filled" selected={editing} onClick={() => setEditing(!editing)} />
            </>
          )} />
        <FilterStrip filterFields={settings.filterFields} describe={describe} asked={asked} onChange={change} />
        <Tiles plural={plural} idleDays={settings.idleDays} counts={view.counts} value={asked.metric} onChange={(metric) => change({ metric })} />
        {view.error && <Failed of={view} />}
        <div className="dl-list-body"><div className="dl-list-main"><div className="dl-list-table-box">
          <ViewTable settings={settings} object={object} describe={describe} view={view} asked={asked} onSort={(sort) => change({ sort })} selected={selected} onSelectedChange={setSelected} inlineEdit={editing} />
        </div></div></div>
      </div>
    </div>
  );
}
