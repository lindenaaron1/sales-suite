import { useMemo, useState } from 'react';
import { Button, Combobox, Icon, InlineAlert, SearchInput, Tabs, Tooltip, useDraggable } from '../../../ui';
import type { DraggedTool } from '../canvas/Canvas';
import { useEditor } from '../editor/context';
import { beforeSave, elementsOf, findElement, findResource, labelOf, nameOf } from '../model/body';
import { BEFORE_SAVE_NOTE, iconOf, kindLabel, toolOf, toolsFor, type Tool } from '../model/kinds';
import type { Pick } from '../model/scope';
import { Fold } from './Fold';

export interface ToolboxProps {
  readonly onAdd: (tool: Tool) => void;
  /** Shows an element on the canvas and opens its panel. */
  readonly onShow: (name: string) => void;
}
/** The left panel, with two tabs: the elements to add, and everything that is in the flow. */
export function Toolbox({ onAdd, onShow }: ToolboxProps) {
  const [tab, setTab] = useState('elements');
  return (
    <aside className="sf-panel sf-panel_left fb-toolbox" aria-label="Toolbox">
      <h2>Toolbox</h2>
      <Tabs label="Toolbox" value={tab} onChange={setTab} tabs={[{ id: 'elements', label: 'Elements', content: <Elements onAdd={onAdd} /> }, { id: 'manager', label: 'Manager', content: <Manager onShow={onShow} /> }]} />
    </aside>
  );
}

function Elements({ onAdd }: Pick_<'onAdd'>) {
  const { body, actions, state } = useEditor();
  const [find, setFind] = useState('');
  const words = find.trim().toLowerCase();
  const tools = useMemo(() => toolsFor(body, actions.length > 0), [body, actions]).filter((t) => t.label.toLowerCase().includes(words));
  return (
    <>
      <SearchInput label="Search elements" placeholder="Search elements..." value={find} onChange={setFind} />
      {(['Interaction', 'Logic', 'Data'] as const).map((group) => {
        const some = tools.filter((t) => t.group === group);
        return some.length ? <Fold key={group} title={`${group} (${some.length})`}><ul>{some.map((t) => <ToolRow key={t.id} tool={t} disabled={state.readOnly !== null} onAdd={() => onAdd(t)} />)}</ul></Fold> : null;
      })}
      {tools.length ? null : <p className="lb-weak">No matching elements.</p>}
      {beforeSave(body) ? <InlineAlert variant="info">{BEFORE_SAVE_NOTE}</InlineAlert> : null}
    </>
  );
}
type Pick_<K extends keyof ToolboxProps> = { readonly [P in K]: ToolboxProps[P] };

function ToolRow({ tool, disabled, onAdd }: { readonly tool: Tool; readonly disabled: boolean; readonly onAdd: () => void }) {
  const { itemProps, handleProps } = useDraggable<DraggedTool>({ id: `tool ${tool.id}`, data: { kind: 'flow element', tool: tool.id }, label: tool.label }, disabled);
  return (
    <li ref={itemProps.ref}>
      <Tooltip side="right" content={tool.description}>
        <button type="button" {...handleProps} data-dnd-handle="" disabled={disabled} aria-label={tool.label} className="slds-button sf-palette-item" onClick={(e) => { if (e.detail === 0 || e.detail === 2) onAdd(); }}>
          <Icon {...iconOf(tool)} size="x-small" /><span className="slds-truncate">{tool.label}</span>
        </button>
      </Tooltip>
    </li>
  );
}

const ALL = 'All';
/** What the flow has of its own. What every flow has (the running user, the date) is only in the pickers. */
const isOwn = (p: Pick): boolean => !p.path.startsWith('$') && p.group !== 'Elements';

function Manager({ onShow }: Pick_<'onShow'>) {
  const { body, scope, state, newResource, editResource } = useEditor();
  const [find, setFind] = useState('');
  const [only, setOnly] = useState(ALL);
  const words = find.trim().toLowerCase();
  const groups = useMemo(() => {
    const map = new Map<string, Pick[]>();
    for (const p of scope.picks.filter(isOwn)) map.set(p.group, [...(map.get(p.group) ?? []), p]);
    return [...map].map(([name, list]) => ({ name, list: list.sort((a, b) => a.label.localeCompare(b.label)) })).sort((a, b) => a.name.localeCompare(b.name));
  }, [scope]);
  const elements = useMemo(() => elementsOf(body).map(({ kind, node }) => ({ name: nameOf(node), label: labelOf(node), word: kindLabel(kind, node), icon: iconOf(toolOf(kind, node)) })).sort((a, b) => a.label.localeCompare(b.label)), [body]);
  const matches = (...texts: readonly string[]): boolean => !words || texts.some((t) => t.toLowerCase().includes(words));
  const open = (path: string): void => {
    if (findResource(body, path)) { editResource(path); return; }
    const element = findElement(body, path) ?? elementsOf(body).find(({ node }) => scope.program.outcomes.get(path)?.decision.name === nameOf(node) || scope.program.screenFields.get(path)?.screen.name === nameOf(node));
    if (element) onShow(nameOf(element.node));
  };
  const shownGroups = groups.filter((g) => only === ALL || only === g.name).map((g) => ({ ...g, list: g.list.filter((p) => matches(p.label, p.path)) })).filter((g) => g.list.length);
  const shownElements = only === ALL || only === 'Elements' ? elements.filter((e) => matches(e.label, e.name, e.word)) : [];
  return (
    <>
      <SearchInput label="Search this automation" placeholder="Search this automation..." value={find} onChange={setFind} />
      <div className="fb-manager-tools">
        <Combobox label="Filter By" value={only} onChange={(v) => setOnly(v ?? ALL)} options={[ALL, ...groups.map((g) => g.name), 'Elements'].map((v) => ({ value: v, label: v }))} />
        <Button disabled={state.readOnly !== null} onClick={() => newResource()}>New Resource</Button>
      </div>
      {shownGroups.length ? <h3 className="fb-manager-title">Resources</h3> : null}
      {shownGroups.map((g) => (
        <Fold key={g.name} title={`${g.name} (${g.list.length})`}>
          <ul>{g.list.map((p) => (
            <li key={p.path} className="fb-manager-row"><Icon name={p.icon} size="x-small" /><span className="slds-truncate" title={p.path}>{p.label}</span><Button variant="base" aria-label={`Details of ${p.label}`} onClick={() => open(p.path)}>Details</Button></li>
          ))}</ul>
        </Fold>
      ))}
      {shownElements.length ? (
        <Fold title={`Elements (${shownElements.length})`}>
          <ul>{shownElements.map((e) => (
            <li key={e.name} className="fb-manager-row"><Icon {...e.icon} size="x-small" /><span className="slds-truncate" title={`${e.name}, ${e.word}`}>{e.label}</span><Button variant="base" aria-label={`Details of ${e.label}`} onClick={() => onShow(e.name)}>Details</Button></li>
          ))}</ul>
        </Fold>
      ) : null}
      {shownGroups.length + shownElements.length ? null : <p className="lb-weak">Nothing in this automation matches.</p>}
    </>
  );
}
