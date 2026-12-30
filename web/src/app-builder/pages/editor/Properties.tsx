import { useState, type Dispatch, type ReactNode } from 'react';
import { Button, Combobox, InlineAlert, Input, PanelResizer, Textarea } from '../../../ui';
import { apiNameProblem, PAGE_TYPES } from '../../designs/names';
import { componentNamed, findItem, isSwitchedOn, setProperty, setRule, SHOWN, templateNamed, textOf, type ComponentDef, type ComponentInstance, type ContentLink, type FieldInstance, type PageBody } from '../../engine';
import { useGo } from '../../frame/leave';
import { pathTo } from '../../frame/routes';
import { Visibility } from '../../visibility/Visibility';
import { useObjectWords } from './preview';
import { PropertyInput } from './PropertyInput';
import type { EditorAction, EditorState } from './state';
import { ancestorsOf, isPart, nameOfItem } from './tree';

export interface PropertiesProps {
  readonly state: EditorState;
  readonly dispatch: Dispatch<EditorAction>;
  readonly fieldLabel: (field: string) => string;
  readonly readOnly: boolean;
  readonly tried: boolean;
  readonly onChangeTemplate: () => void;
  /** Record Detail's and the Highlights Panel's "Upgrade Now". */
  readonly onUpgrade: (id: string) => void;
}

/** The right panel: the page's own properties, or those of what is selected, with "Page > ..." above them. */
export function Properties({ state, dispatch, fieldLabel, readOnly, tried, onChangeTemplate, onUpgrade }: PropertiesProps) {
  const [width, setWidth] = useState(326);
  const { body, name } = state.now;
  const { selected } = state;
  const found = selected === null ? undefined : findItem(body, selected);
  const change = (next: PageBody, key?: string): void => dispatch({ type: 'edit', body: next, ...(key && { key }) });
  const select = (id: string | null): void => dispatch({ type: 'select', id });

  let content: ReactNode;
  if (selected !== null && found?.field) content = <FieldProperties key={selected} field={found.field} page={body} onChange={change} readOnly={readOnly} />;
  else if (selected !== null && found?.component) content = <ComponentProperties key={selected} component={found.component} page={body} onChange={change} onSelect={select} onUpgrade={onUpgrade} readOnly={readOnly} tried={tried} />;
  else content = <PageProperties body={body} name={name} dispatch={dispatch} readOnly={readOnly} tried={tried} onChangeTemplate={onChangeTemplate} />;

  const chain = selected === null || !found ? [] : [...ancestorsOf(body, selected).filter((id) => findItem(body, id)?.component?.componentName !== 'flexipage:column'), selected];
  return (
    <aside className="sf-panel sf-panel_right" style={{ width }} aria-label="Properties">
      <div className="sf-panel-head">
        {chain.length === 0 ? <h2>Page</h2> : (
          <nav className="lb-crumbs" aria-label="Selected component">
            <button type="button" onClick={() => select(null)}>Page</button>
            {chain.map((id, i) => <span key={id}> &gt; {i === chain.length - 1 ? <h2 className="lb-crumb-now">{nameOfItem(body, id, fieldLabel)}</h2> : <button type="button" onClick={() => select(id)}>{nameOfItem(body, id, fieldLabel)}</button>}</span>)}
          </nav>
        )}
      </div>
      <div className="sf-panel-body lb-form">{content}</div>
      <PanelResizer side="right" width={width} onResize={setWidth} />
    </aside>
  );
}

/** What can't be changed here stands in a grey box. */
const Fixed = ({ label, required, value }: { readonly label: string; readonly required?: boolean; readonly value: string }) => <Input label={label} required={required} disabled value={value} onChange={() => undefined} />;

interface PagePropertiesProps extends Pick<PropertiesProps, 'dispatch' | 'readOnly' | 'tried' | 'onChangeTemplate'> {
  readonly body: PageBody;
  readonly name: string;
}
function PageProperties({ body, name, dispatch, readOnly, tried, onChangeTemplate }: PagePropertiesProps) {
  const object = useObjectWords(body.sobjectType);
  return (
    <>
      <Input label="Label" required disabled={readOnly} value={body.masterLabel} maxLength={80} error={tried && !body.masterLabel.trim() ? 'Complete this field.' : null} onChange={(v) => dispatch({ type: 'edit', body: { ...body, masterLabel: v }, key: 'label' })} />
      <Input label="API Name" required disabled={readOnly} value={name} maxLength={80} error={tried ? apiNameProblem(name) : null} onChange={(v) => dispatch({ type: 'name', name: v })} />
      <Fixed label="Page Type" required value={PAGE_TYPES[body.type]} />
      {body.type === 'RecordPage' ? <Fixed label="Object" value={object.one} /> : null}
      <div className="lb-template-field"><Fixed label="Template" value={templateNamed(body.template.name)?.label ?? body.template.name} />{readOnly ? null : <Button onClick={onChangeTemplate}>Change</Button>}</div>
      <Textarea label="Description" disabled={readOnly} rows={4} maxLength={255} value={body.description ?? ''} onChange={(v) => dispatch({ type: 'edit', body: { ...body, description: v || null }, key: 'description' })} />
    </>
  );
}

const LINKS: Readonly<Record<ContentLink, { readonly label: string; readonly path: (object: string) => string }>> = {
  compactLayout: { label: 'Set Fields Using Compact Layouts', path: (o) => pathTo('objects', o, 'compact-layouts') },
  pageLayout: { label: 'Set Fields and Actions Using Page Layouts', path: (o) => pathTo('objects', o, 'page-layouts') },
  layoutFields: { label: 'Set Fields in Page Layouts', path: (o) => pathTo('objects', o, 'page-layouts') },
  layoutLists: { label: 'Set Related Lists in Page Layouts', path: (o) => pathTo('objects', o, 'page-layouts') },
  path: { label: 'Configure the Path', path: (o) => pathTo('objects', o, 'path') },
  listView: { label: 'Change List Views', path: (o) => pathTo('list-views', o) },
  quickAction: { label: 'View and Edit Actions', path: (o) => pathTo('objects', o, 'actions') },
};

/** What the button "Upgrade Now" offers, for a component that still takes its content from the page layout. */
function upgradeOf(c: ComponentInstance): { readonly title: string; readonly text: string } | null {
  if (c.componentName === 'force:detailPanel') return { title: 'Upgrade to Dynamic Forms', text: 'You can configure record detail sections and fields right inside the App Builder.' };
  if (c.componentName === 'force:highlightsPanel' && textOf(c, 'enableActionsConfiguration') !== 'true') return { title: 'Upgrade to Dynamic Actions', text: 'You can now configure dynamic actions for the highlights panel in the App Builder.' };
  return null;
}

interface ComponentPropertiesProps {
  readonly component: ComponentInstance;
  readonly page: PageBody;
  readonly onChange: (next: PageBody, key?: string) => void;
  readonly onSelect: (id: string) => void;
  readonly onUpgrade: (id: string) => void;
  readonly readOnly: boolean;
  readonly tried: boolean;
}
function ComponentProperties({ component, page, onChange, onSelect, onUpgrade, readOnly, tried }: ComponentPropertiesProps) {
  const go = useGo();
  const def = componentNamed(component.componentName);
  if (!def) return <InlineAlert variant="warning">This component does not exist any more. Delete it to save the page.</InlineAlert>;
  const upgrade = upgradeOf(component);
  const object = page.sobjectType ?? '';
  return (
    <>
      {def.notice && !upgrade ? <Notice def={def} /> : null}
      {upgrade ? <InlineAlert><strong>{upgrade.title}</strong><br />{upgrade.text} {readOnly ? null : <Button variant="base" onClick={() => onUpgrade(component.identifier)}>Upgrade Now</Button>}</InlineAlert> : null}
      {def.properties.filter((p) => shows(p, component)).map((p) => <PropertyInput key={p.name} def={p} component={component} page={page} onChange={onChange} onSelect={onSelect} tried={tried} disabled={readOnly} />)}
      {def.contentFrom ? (
        <div>
          <p>{def.contentFrom.text}</p>
          <ul className="lb-links">{def.contentFrom.links.map((l) => { const { label, path } = LINKS[l]; return <li key={l}><a href={path(object)} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); go(path(object)); }}>{label}</a></li>; })}</ul>
        </div>
      ) : null}
      {component.componentName === 'flexipage:blankSpace' || component.componentName === 'flexipage:column' ? null : (
        <Visibility switchedOn={isPart(component.componentName) ? undefined : isSwitchedOn(component)} onSwitch={(on) => onChange(setProperty(page, component.identifier, SHOWN.name, on ? null : 'false'))} title={isPart(component.componentName) ? `Set ${def.label} Visibility` : 'Set Component Visibility'} disabled={readOnly} rule={component.visibilityRule} object={page.sobjectType} onChange={(rule) => onChange(setRule(page, component.identifier, rule), `${component.identifier} rule`)} />
      )}
    </>
  );
}

const Notice = ({ def }: { readonly def: ComponentDef }) => (def.name === 'flexipage:accordion' ? <p>{def.notice}</p> : <InlineAlert variant={def.name === 'flexipage:filterListCard' ? 'warning' : 'info'}>{def.notice}</InlineAlert>);

/** The content of a tab is on the canvas, and the switch for dynamic actions is the button "Upgrade Now". */
const shows = (p: ComponentDef['properties'][number], c: ComponentInstance): boolean =>
  p.kind !== 'hidden' && !(isPart(c.componentName) && p.name === 'body') && p.name !== 'enableActionsConfiguration' && (!p.shownWhen || textOf(c, p.shownWhen.name) === p.shownWhen.value);

interface FieldPropertiesProps {
  readonly field: FieldInstance;
  readonly page: PageBody;
  readonly onChange: (next: PageBody, key?: string) => void;
  readonly readOnly: boolean;
}
function FieldProperties({ field, page, onChange, readOnly }: FieldPropertiesProps) {
  const behavior = field.fieldInstanceProperties.find((p) => p.name === 'uiBehavior')?.value ?? 'none';
  return (
    <>
      <Combobox label="UI Behavior" disabled={readOnly} options={[{ value: 'none', label: 'None' }, { value: 'readonly', label: 'Read-Only' }, { value: 'required', label: 'Required' }]} value={behavior} onChange={(v) => v && onChange(setProperty(page, field.identifier, 'uiBehavior', v))} />
      <Visibility title="Set Field Visibility" disabled={readOnly} rule={field.visibilityRule} object={page.sobjectType} onChange={(rule) => onChange(setRule(page, field.identifier, rule), `${field.identifier} rule`)} />
    </>
  );
}
