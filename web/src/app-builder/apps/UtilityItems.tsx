import { useState } from 'react';
import { Button, Checkbox, Combobox, Icon, iconOr, ICON_NAMES, Input, MenuButton, moveItem } from '../../ui';
import { DesignChoice, ObjectChoice, ObjectChoices } from '../pages/editor/choices';
import { missingSettings, REPEATED_ITEMS, usualIcon, UTILITY_ITEMS, type UtilityItem, type UtilityProperties } from './body';
import { firstProblem, SIZES } from './draft';
import type { PanelProps } from './panels';

const ICONS = ICON_NAMES.utility.map((name) => ({ value: name, label: name.replaceAll('_', ' ') }));

interface OwnSettingsProps { readonly item: UtilityItem; readonly tried: boolean; readonly readOnly: boolean; readonly onChange: (properties: UtilityProperties) => void }

function OwnSettings({ item, tried, readOnly, onChange }: OwnSettingsProps) {
  const now = item.properties ?? {};
  const text = (name: string): string => (typeof now[name] === 'string' ? now[name] : '');
  if (item.component === 'flexipage:recentItems') {
    const objects = now['entityNames'];
    return (
      <>
        <ObjectChoices label="Objects" disabled={readOnly} value={typeof objects === 'string' || !objects ? [] : objects} helpText="Leave it empty to show the records of every object." onChange={(entityNames) => onChange({ ...now, entityNames })} />
        <Input label="Number of Records to Display" type="number" scale={0} min={1} max={20} disabled={readOnly} value={Number(text('pageSize') || 10)} onChange={(n) => onChange({ ...now, pageSize: String(n ?? 10) })} />
      </>
    );
  }
  const missing = tried ? missingSettings(item) : [];
  const [object, list] = [text('entityName'), text('filterName')];
  const error = (name: string): string | null => (missing.includes(name) ? 'Complete this field.' : null);
  return (
    <>
      <ObjectChoice label="Object" required disabled={readOnly} value={object || null} error={error('entityName')} onChange={(entityName) => onChange({ entityName: entityName ?? '' })} />
      <DesignChoice label="Filter" required kind="listView" object={object || null} waitFor="Choose an object first" disabled={readOnly} helpText="The list view that shows in the panel." value={list ? list.slice(list.indexOf('.') + 1) : null} error={error('filterName')} onChange={(name) => onChange({ ...now, filterName: name ? `${object}.${name}` : '' })} />
    </>
  );
}

/** The bar at the foot of the app: its items, their order, and each one's panel. */
export function UtilityItems({ draft, onChange, readOnly, tried }: PanelProps) {
  const { utility } = draft;
  const { items } = utility;
  const wrong = tried ? firstProblem(draft)?.item : undefined;
  const [at, setAt] = useState<string | null>(wrong ?? items[0]?.identifier ?? null);
  const index = items.findIndex((i) => i.identifier === at);
  const item = items[index];
  const put = (next: readonly UtilityItem[]): void => onChange({ ...draft, utility: { ...utility, items: next } });
  const change = (part: Partial<UtilityItem>): void => put(items.map((i) => (i === item ? { ...i, ...part } : i)));
  const add = (known: (typeof UTILITY_ITEMS)[number]): void => {
    const identifier = `${known.component.replace(/\W+/g, '_')}_${Date.now().toString(36)}`;
    put([...items, { ...known, identifier, startAutomatically: false }]);
    setAt(identifier);
  };
  const free = UTILITY_ITEMS.filter((u) => REPEATED_ITEMS.has(u.component) || !items.some((i) => i.component === u.component));
  const size = (label: string, key: 'width' | 'height', helpText: string) => <Input label={label} type="number" scale={0} {...SIZES} disabled={readOnly} helpText={helpText} value={item![key]} onChange={(n) => change({ [key]: n ?? (key === 'width' ? 340 : 480) })} />;
  return (
    <>
      <h2 className="lb-title">Utility Items</h2>
      <p className="lb-app-intro">The bar at the foot of the app. Its items open over the page and stay there while you go on.</p>
      <div className="lb-columns">
        <div className="lb-form">
          {readOnly ? null : <MenuButton label="Add Utility Item" variant="neutral" align="start" disabled={free.length === 0} items={free.map((u) => ({ id: u.component, label: u.label, onSelect: () => add(u) }))} />}
          <Combobox label="Utility Bar Alignment" disabled={readOnly} options={[{ value: 'default', label: 'Default' }, { value: 'centered', label: 'Centered' }]} value={utility.centered ? 'centered' : 'default'} helpText="Default puts the items at the left." onChange={(v) => onChange({ ...draft, utility: { ...utility, centered: v === 'centered' } })} />
          <ul className="lb-pick-list" aria-label="Utility items">
            {items.map((i) => <li key={i.identifier}><button type="button" aria-pressed={i.identifier === at} onClick={() => setAt(i.identifier)}><Icon name={iconOr(`utility:${i.icon}`, usualIcon(i.component))} size="x-small" /><span>{i.label}</span></button></li>)}
          </ul>
          {items.length === 0 ? <p className="lb-weak">This app has no utility bar.</p> : null}
        </div>
        {item ? (
          <div className="lb-form">
            <h3 className="lb-heading">Utility Item Properties</h3>
            {readOnly ? null : (
              <div className="lb-buttons">
                <Button disabled={index === 0} onClick={() => put(moveItem(items, index, index - 1))}>Move Up</Button>
                <Button disabled={index === items.length - 1} onClick={() => put(moveItem(items, index, index + 2))}>Move Down</Button>
                <Button onClick={() => { put(items.filter((i) => i !== item)); setAt(null); }}>Remove</Button>
              </div>
            )}
            {item.component !== 'notes:notesUtilityItem' ? <OwnSettings item={item} tried={tried} readOnly={readOnly} onChange={(properties) => change({ properties })} /> : null}
            <Input label="Label" required disabled={readOnly} maxLength={40} value={item.label} helpText="The name in the utility bar." error={tried && !item.label.trim() ? 'Complete this field.' : null} onChange={(label) => change({ label })} />
            <Combobox label="Icon" searchable disabled={readOnly} options={ICONS} value={item.icon} helpText="The picture beside the label." onChange={(icon) => icon && change({ icon })} />
            {size('Panel Width', 'width', 'The width of the open panel, in pixels.')}
            {size('Panel Height', 'height', 'The height of the open panel, in pixels.')}
            <Checkbox label="Start automatically" disabled={readOnly} checked={item.startAutomatically} helpText="Loads the item with the app instead of when somebody opens it." onChange={(startAutomatically) => change({ startAutomatically })} />
          </div>
        ) : null}
      </div>
    </>
  );
}
