import { useMemo, useState, type Dispatch, type ReactNode } from 'react';
import { ButtonIcon, Icon, iconOr, MenuButton, SearchInput, Section, Tabs, Tooltip, useDraggable, type IconName } from '../../../ui';
import { COMPONENTS, fieldsOnPage, fits, palette, type ComponentDef, type FieldDef, type FieldType } from '../../engine';
import { pathTo } from '../../frame/routes';
import { PlainLink } from '../../frame/Shell';
import type { EditorAction, EditorState } from './state';
import { added, canAdd, type Dragged } from './tree';

interface PaletteProps {
  readonly state: EditorState;
  readonly dispatch: Dispatch<EditorAction>;
  /** Of a record page's object; null for other pages. */
  readonly fields: readonly FieldDef[] | null;
  readonly objectLabel: string;
  readonly onRefresh: () => void;
}

/** A part without an icon of its own gets the one of a section. */
const iconOfPart = (icon: string): IconName => (icon === 'standard:default' ? 'standard:section' : iconOr(icon, 'standard:section'));
const matches = (words: string, ...texts: readonly string[]): boolean => texts.some((t) => t.toLowerCase().includes(words));

/** The left panel: what can be put on the page. Drag it, or press Enter to put it after what is selected. */
export function Palette({ state, dispatch, fields, objectLabel, onRefresh }: PaletteProps) {
  const [tab, setTab] = useState('components');
  const [find, setFind] = useState('');
  const [alwaysIcons, setAlwaysIcons] = useState(false);
  const { body } = state.now;
  const words = find.trim().toLowerCase();
  const all = useMemo(() => palette(body.type, body.sobjectType), [body.type, body.sobjectType]);
  const add = (dragged: Dragged): void => {
    const next = added(body, state.target ?? state.selected, dragged);
    if (next) dispatch({ type: 'edit', body: next.body, select: next.select });
  };
  const items = (group: ComponentDef['group']) => all.filter((c) => c.group === group && (!words || matches(words, c.label, c.description)));
  const component = (c: ComponentDef) => <ComponentItem key={c.name} def={c} full={!canAdd(body, c.name)} icons={alwaysIcons} onAdd={() => add({ kind: 'component', name: c.name })} />;
  const group = (title: string, list: readonly ComponentDef[]) => <Fold title={title} count={list.length}>{list.length ? <ul>{list.map(component)}</ul> : <p className="lb-weak">{words ? 'No components match.' : 'None'}</p>}</Fold>;
  const search = (label: string, above?: ReactNode) => (
    <div className="lb-palette-find">
      {above}
      <SearchInput label={label} placeholder="Search..." value={find} onChange={setFind} />
      <MenuButton icon="utility:settings" label="Palette settings" more variant="border" align="end" items={[
        { id: 'refresh', label: 'Refresh components', onSelect: onRefresh }, { type: 'divider' }, { type: 'header', label: 'Form Factor' },
        { id: 'always', label: 'Always show icons', checked: alwaysIcons, onSelect: () => setAlwaysIcons(true) }, { id: 'hover', label: 'Show icons on hover', checked: !alwaysIcons, onSelect: () => setAlwaysIcons(false) },
      ]} />
    </div>
  );

  const tabs = [{ id: 'components', label: 'Components', content: <>{search('Search components')}{group('Standard', items('Standard'))}{group('Custom', items('Custom'))}</> }];
  if (fields && body.sobjectType) {
    const parts = fieldParts(body.sobjectType).filter((c) => !words || matches(words, c.label));
    tabs.push({
      id: 'fields', label: 'Fields',
      content: <>{search('Search fields', <PlainLink className="lb-palette-object" to={pathTo('objects', body.sobjectType)}>{objectLabel}</PlainLink>)}<FieldList state={state} fields={fields} words={words} onAdd={(field) => add({ kind: 'field', field })} parts={parts} component={component} /></>,
    });
  }
  return (
    <aside className="sf-panel sf-panel_left lb-palette" aria-label="Components and fields">
      <Tabs label="Components and fields" tabs={tabs} value={tabs.some((t) => t.id === tab) ? tab : 'components'} onChange={setTab} />
    </aside>
  );
}

function Fold({ title, count, children }: { readonly title: string; readonly count: number; readonly children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return <Section title={`${title} (${count})`} open={open} onToggle={setOpen}>{children}</Section>;
}

const fieldParts = (object: string | null): readonly ComponentDef[] => COMPONENTS.filter((c) => c.group === 'Fields' && c.inPalette && fits(c, 'RecordPage', object)).sort((a, b) => a.label.localeCompare(b.label));

function ComponentItem({ def, full, icons, onAdd }: { readonly def: ComponentDef; readonly full: boolean; readonly icons: boolean; readonly onAdd: () => void }) {
  const { itemProps, handleProps } = useDraggable<Dragged>({ id: `new ${def.name}`, data: { kind: 'component', name: def.name }, label: def.label }, full);
  const about = <><strong>{def.label}</strong><br />{def.description}<br />Supported form factor: desktop<br />{full ? 'It is already on this page.' : 'Drag it onto the page, or press Enter to add it after what is selected.'}</>;
  return (
    <li className={icons ? 'lb-palette-row lb-palette-row_icons' : 'lb-palette-row'}>
      <Tooltip side="right" content={about}>
        <button type="button" {...handleProps} data-dnd-handle="" ref={itemProps.ref} aria-disabled={full || undefined} aria-label={def.label} className="slds-button sf-palette-item" onClick={(e) => { if (e.detail === 0 && !full) onAdd(); }}>
          <Icon name={iconOfPart(def.icon)} size="x-small" /><span className="slds-truncate">{def.label}</span>
          <span className="lb-form-factor"><Icon name="utility:desktop" size="xx-small" /></span>
        </button>
      </Tooltip>
    </li>
  );
}

interface FieldListProps {
  readonly state: EditorState;
  readonly fields: readonly FieldDef[];
  readonly words: string;
  readonly parts: readonly ComponentDef[];
  readonly component: (c: ComponentDef) => React.ReactNode;
  readonly onAdd: (field: string) => void;
}
function FieldList({ state, fields, words, parts, component, onAdd }: FieldListProps) {
  const [tip, setTip] = useState(true);
  const placed = useMemo(() => fieldsOnPage(state.now.body), [state.now.body]);
  const shown = useMemo(() => fields.filter((f) => !words || matches(words, f.label, f.name)).sort((a, b) => a.label.localeCompare(b.label)), [fields, words]);
  const required = shown.filter((f) => f.required && f.createable && f.type !== 'boolean');
  const list = (title: string, some: readonly FieldDef[]) => (
    <Fold title={title} count={some.length}>{some.length ? <ul>{some.map((f) => <FieldItem key={f.name} field={f} placed={placed.has(f.name)} onAdd={() => onAdd(f.name)} />)}</ul> : <p className="lb-weak">{words ? 'No fields match.' : 'None'}</p>}</Fold>
  );
  return (
    <>
      <Fold title="Fields Components" count={parts.length}><ul>{parts.map(component)}</ul></Fold>
      {tip ? (
        <div className="lb-tip">
          <p>Drag a field into a Field Section or a Dynamic Highlights Panel.</p>
          <ButtonIcon icon="utility:close" label="Close this tip" size="small" onClick={() => setTip(false)} />
        </div>
      ) : null}
      {list('Universally Required Fields', required)}
      {list('Fields', shown.filter((f) => !required.includes(f)))}
    </>
  );
}

const TYPE_ICONS: Partial<Record<FieldType, IconName>> = {
  picklist: 'standard:picklist_type', multipicklist: 'standard:multi_picklist', boolean: 'standard:toggle', date: 'standard:date_input', datetime: 'standard:date_time', time: 'standard:date_time',
  currency: 'standard:currency', double: 'standard:number_input', int: 'standard:number_input', percent: 'standard:number_input', formula: 'standard:formula',
  textarea: 'standard:textarea', longtextarea: 'standard:textarea', richtext: 'standard:display_rich_text', reference: 'standard:record_lookup', phone: 'standard:call', email: 'standard:email', url: 'standard:link', address: 'standard:address',
};
const iconOfType = (type: FieldType): IconName => TYPE_ICONS[type] ?? 'standard:text';

function FieldItem({ field, placed, onAdd }: { readonly field: FieldDef; readonly placed: boolean; readonly onAdd: () => void }) {
  const { itemProps, handleProps } = useDraggable<Dragged>({ id: `field ${field.name}`, data: { kind: 'field', field: field.name }, label: field.label }, placed);
  return (
    <li>
      <button type="button" {...handleProps} data-dnd-handle="" ref={itemProps.ref} aria-disabled={placed || undefined} aria-label={placed ? `${field.label}, on the page` : field.label} title={field.name} className="slds-button sf-palette-item" onClick={(e) => { if (e.detail === 0 && !placed) onAdd(); }}>
        <Icon name={iconOfType(field.type)} size="x-small" className="lb-field-icon" /><span className="slds-truncate">{field.label}</span>
      </button>
    </li>
  );
}
