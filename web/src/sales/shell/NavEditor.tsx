import { useState } from 'react';
import type { Design } from '../../../../packages/platform/src/contracts.js';
import { Button, ButtonIcon, cx, Icon, iconOr, Input, Modal, SearchInput, SortableList, VerticalNavigation } from '../../ui';
import { useSession } from '../api/context';
import { bodyOfTab } from '../nav/tabs';
import { useAskToClose } from '../../lib/unsaved';

/** A person's own bar: the tabs in their order; a tab they added may carry their own name. */
export interface NavItem { readonly tab: string; readonly label?: string }
export const appTabs = (app: Design): readonly string[] => (app.body['tabs'] as readonly string[] | undefined) ?? [];
/** The app's own tabs always stay. One it got after the person arranged the bar goes behind the tab it follows in the app. */
export function navItems(app: Design, own: readonly NavItem[] | null, known: readonly string[]): readonly NavItem[] {
  const usual = appTabs(app);
  const items = own ? [...own] : usual.map((tab): NavItem => ({ tab }));
  usual.forEach((tab, i) => {
    if (items.some((o) => o.tab === tab)) return;
    const before = items.findIndex((o) => o.tab === usual[i - 1]);
    items.splice(i > 0 && before < 0 ? items.length : before + 1, 0, { tab });
  });
  return items.filter((i) => known.includes(i.tab));
}

export interface NavEditorProps { readonly items: readonly NavItem[]; readonly favourites: readonly string[]; readonly onSave: (items: readonly NavItem[] | null) => void; readonly onClose: () => void }

export function NavEditor({ items, favourites, onSave, onClose }: NavEditorProps) {
  const { app, tabs = [] } = useSession();
  const [draft, setDraft] = useState<readonly NavItem[]>(items);
  const [reset, setReset] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const usual = appTabs(app);
  const tabOf = (name: string): Design | undefined => tabs.find((t) => t.name === name);
  const labelOf = (item: NavItem): string => item.label || tabOf(item.tab)?.label || item.tab;
  const put = (next: readonly NavItem[]): void => { setDraft(next); setReset(false); };
  const changed = reset || JSON.stringify(draft) !== JSON.stringify(items);
  const { close } = useAskToClose(changed, onClose);
  if (adding) return <AddItems tabs={tabs.filter((t) => !draft.some((d) => d.tab === t.name))} favourites={favourites} onClose={() => setAdding(false)} onAdd={(names) => { put([...draft, ...names.map((tab) => ({ tab }))]); setAdding(false); }} />;
  return (
    <Modal title={`Edit ${app.label} App Navigation Items`} onClose={close}
      footerStart={<Button variant="base" onClick={() => { setDraft(navItems(app, null, tabs.map((t) => t.name))); setReset(true); }}>Reset Navigation to Default</Button>}
      footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={!changed} onClick={() => { onSave(reset ? null : draft); onClose(); }}>Save</Button></>}>
      <p>Put the tabs of this app in your order. Tabs you added yourself can be renamed or removed.</p>
      <div className="dl-nav-edit-head"><h3>Navigation Items ({draft.length})</h3><Button onClick={() => setAdding(true)}>Add More Items</Button></div>
      <SortableList label="Navigation items" className="dl-nav-edit" items={draft} itemId={(i) => i.tab} itemLabel={labelOf} onReorder={put} render={(item, drag) => {
        const own = !usual.includes(item.tab);
        return (
          <div {...drag.itemProps} className={cx('dl-nav-edit-row', drag.dragging && 'sf-dragging')}>
            <span {...drag.handleProps} className="dl-nav-grip"><Icon name="utility:drag_and_drop" size="x-small" title="Reorder" /></span>
            <Icon name={iconOr(bodyOfTab(tabOf(item.tab) ?? ({ body: {} } as Design)).icon ?? '')} size="small" />
            {renaming === item.tab ? <Input label="Name" hideLabel value={item.label ?? labelOf(item)} onChange={(label) => put(draft.map((d) => (d.tab === item.tab ? { ...d, label } : d)))} maxLength={40} autoFocus onBlur={() => setRenaming(null)} /> : <span className="dl-row-main">{labelOf(item)}</span>}
            {own && renaming !== item.tab && <ButtonIcon icon="utility:edit" label={`Rename ${labelOf(item)}`} onClick={() => setRenaming(item.tab)} />}
            {own && <ButtonIcon icon="utility:close" label={`Remove ${labelOf(item)}`} onClick={() => put(draft.filter((d) => d.tab !== item.tab))} />}
          </div>
        );
      }} />
    </Modal>
  );
}

function AddItems({ tabs, favourites, onAdd, onClose }: { readonly tabs: readonly Design[]; readonly favourites: readonly string[]; readonly onAdd: (names: readonly string[]) => void; readonly onClose: () => void }) {
  const [side, setSide] = useState('all');
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<readonly string[]>([]);
  const shown = tabs.filter((t) => (side === 'all' || favourites.includes(t.name)) && t.label.toLowerCase().includes(text.trim().toLowerCase())).sort((a, b) => a.label.localeCompare(b.label));
  return (
    <Modal title="Add Items" size="medium" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={!picked.length} onClick={() => onAdd(picked)}>Add {picked.length === 1 ? '1 Nav Item' : `${picked.length || ''} Nav Items`.trim()}</Button></>}>
      <div className="dl-add-items">
        <VerticalNavigation label="Available Items" current={side} onSelect={setSide} sections={[{ id: 'available', label: 'Available Items', items: [{ id: 'favorites', label: 'Favorites' }, { id: 'all', label: 'All' }] }]} />
        <div className="dl-form">
          <SearchInput label="Search items" placeholder={side === 'all' ? 'Search all items...' : 'Search favorites...'} value={text} onChange={setText} />
          <p className="dl-none" role="status">{picked.length} {picked.length === 1 ? 'item' : 'items'} selected</p>
          <ul className="dl-rows dl-add-list">
            {shown.map((t) => {
              const on = picked.includes(t.name);
              return <li key={t.name} className="dl-row-line"><ButtonIcon icon={on ? 'utility:check' : 'utility:add'} label={on ? `Take ${t.label} out` : `Add ${t.label}`} aria-pressed={on} onClick={() => setPicked(on ? picked.filter((p) => p !== t.name) : [...picked, t.name])} /><Icon name={iconOr(bodyOfTab(t).icon ?? '')} size="small" /><span className="dl-row-main">{t.label}</span></li>;
            })}
            {shown.length === 0 && <li className="dl-none">Nothing to add here.</li>}
          </ul>
        </div>
      </div>
    </Modal>
  );
}
