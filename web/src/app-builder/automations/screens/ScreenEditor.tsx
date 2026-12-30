import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Accordion, Button, CanvasItem, Checkbox, cx, DragArea, DropLine, EmptyRegion, Icon, Input, Modal, RichText, SearchInput, Textarea, useDraggable, useDroppable } from '../../../ui';
import type { JsonObject } from '../../engine';
import { useEditor, useNodeEdit } from '../editor/context';
import { useAskToClose } from '../../frame/leave';
import { findElement, labelOf, nameOf, namesIn, objects, put, text } from '../model/body';
import { componentTitle, fieldAt, findSpot, inputOf, insertField, isPart, moveField, newComponent, removeField, SCREEN_TOOLS, screenToolOf, setField, visibilityOf, type ScreenTool, type Spot } from '../model/screens';
import { NameInput } from '../panels/Names';
import { Fold } from '../toolbox/Fold';
import { ComponentProperties } from './ComponentProperties';
import { StillPart } from './PartSettings';

type Dragged = { readonly kind: 'new component'; readonly tool: string } | { readonly kind: 'component'; readonly name: string };
const isDragged = (data: unknown): data is Dragged => typeof data === 'object' && data !== null && 'kind' in data && ((data as Dragged).kind === 'new component' || (data as Dragged).kind === 'component');

/** "New Screen" / "Edit Screen": the components at the left, the screen in the middle, the settings at the right. */
export function ScreenEditor({ name: opened, onClose }: { readonly name: string; readonly onClose: () => void }) {
  const { body, dispatch, state } = useEditor();
  const before = useRef(body);
  const undoTo = useRef(state.past.length);
  const [name, setName] = useState(opened);
  // The screen itself can get another API name while its editor is open: it stays at the same place in the list.
  const at = useRef(objects(body['screens']).findIndex((s) => nameOf(s) === opened));
  const now = nameOf(objects(body['screens'])[at.current] ?? {});
  if (now && now !== name) setName(now);
  const node = findElement(body, now || name)?.node;
  const changed = state.past.length !== undoTo.current;
  const { close } = useAskToClose(changed, () => {
    if (changed) dispatch({ type: 'edit', body: before.current, select: opened });
    onClose();
  });
  if (!node) return null;
  return (
    <Modal title="Edit Screen" size="full" flush className="fb-screen-window" onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" onClick={onClose}>Done</Button></>}>
      <DragArea><Inside node={node} /></DragArea>
    </Modal>
  );
}

function Inside({ node }: { readonly node: JsonObject }) {
  const { body } = useEditor();
  const { change, disabled, lock } = useNodeEdit('screens', node);
  const [chosen, setChosen] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const spot = chosen === null ? null : findSpot(node, chosen);
  const last = useRef<Spot | null>(null);
  if (spot) last.current = spot;
  // A new API name leaves the component where it was.
  const now = spot ?? (chosen !== null ? last.current : null);
  const field = now && fieldAt(node, now);
  const canvasBox = useRef<HTMLDivElement | null>(null);
  const settings = useRef<HTMLElement | null>(null);
  const place = field && now ? now.join('.') : null;
  useEffect(() => {
    if (place !== null) canvasBox.current?.querySelector(`[data-spot="${place}"]`)?.scrollIntoView({ block: 'nearest' });
    if (settings.current) settings.current.scrollTop = 0;
  }, [place]);
  const add = (tool: ScreenTool, to: Spot): void => {
    const made = newComponent(namesIn(body), tool);
    change(insertField(node, to, made));
    setChosen(nameOf(made));
  };
  const drop = (data: Dragged, to: Spot): void => {
    if (data.kind === 'component') { change(moveField(node, data.name, to)); return; }
    const tool = SCREEN_TOOLS.find((t) => t.id === data.tool);
    if (tool) add(tool, to);
  };
  const words = find.trim().toLowerCase();
  const after = (): Spot => (now && now.length === 1 ? [now[0]! + 1] : [objects(node['fields']).length]);
  const group = (title: ScreenTool['group']) => (
    <Fold title={title}><ul>{SCREEN_TOOLS.filter((t) => t.group === title && t.label.toLowerCase().includes(words)).map((t) => <ToolItem key={t.id} tool={t} disabled={disabled} onAdd={() => add(t, after())} />)}</ul></Fold>
  );
  const canvas: CanvasParts = { chosen: field ? nameOf(field) : null, disabled, onChoose: setChosen, onDrop: drop, onDelete: (s) => { change(removeField(node, s)); setChosen(null); } };
  return (
    <div className="fb-screen">
      <aside className="fb-screen-side" aria-label="Components">
        <SearchInput label="Search components" placeholder="Search components..." value={find} onChange={setFind} />
        {group('Input')}{group('Display')}
      </aside>
      <div ref={canvasBox} className="fb-screen-canvas" onClick={() => setChosen(null)}>
        {lock ? <p className="fb-lock"><Icon name="utility:lock" size="x-small" />{lock}</p> : null}
        <div className="fb-screen-page">
          {node['showHeader'] === false ? null : <div className="fb-screen-head">{text(body['label']) || 'Automation'}</div>}
          <Fields list={objects(node['fields'])} above={[]} label="Screen" {...canvas} />
          {node['showFooter'] === false ? null : (
            <div className="fb-screen-foot">
              {node['allowBack'] === false ? null : <span className="slds-button slds-button_neutral">{text(node['backButtonLabel']) || 'Previous'}</span>}
              <span className="slds-button slds-button_brand">{text(node['nextOrFinishButtonLabel']) || (node['connector'] ? 'Next' : 'Finish')}</span>
            </div>
          )}
        </div>
      </div>
      <aside ref={settings} className="fb-screen-side" aria-label="Properties">
        {field && now ? (
          <><button type="button" className="fb-link" onClick={() => setChosen(null)}>Screen Properties</button> <span className="lb-weak">&gt; {componentTitle(field)}</span>
            <ComponentProperties key={now.join('.')} field={field} disabled={disabled} onChange={(next, key) => change(setField(node, now, next), key && `${now.join('.')} ${key}`)} /></>
        ) : <ScreenSettings node={node} disabled={disabled} change={change} />}
      </aside>
    </div>
  );
}

function ToolItem({ tool, disabled, onAdd }: { readonly tool: ScreenTool; readonly disabled: boolean; readonly onAdd: () => void }) {
  const { itemProps, handleProps } = useDraggable<Dragged>({ id: `new component ${tool.id}`, data: { kind: 'new component', tool: tool.id }, label: tool.label }, disabled);
  return (
    <li><button type="button" {...handleProps} data-dnd-handle="" ref={itemProps.ref} disabled={disabled} aria-label={tool.label} className="slds-button sf-palette-item" onClick={(e) => { if (e.detail === 0 || e.detail === 2) onAdd(); }}>
      <Icon name={tool.icon} size="x-small" /><span className="slds-truncate">{tool.label}</span>
    </button></li>
  );
}

interface CanvasParts {
  readonly chosen: string | null;
  readonly disabled: boolean;
  readonly onChoose: (name: string) => void;
  readonly onDrop: (data: Dragged, to: Spot) => void;
  readonly onDelete: (spot: Spot) => void;
}
function Fields({ list, above, label, ...p }: CanvasParts & { readonly list: readonly JsonObject[]; readonly above: Spot; readonly label: string }) {
  const { isOver, index, ready, dropProps } = useDroppable({
    id: `screen ${above.join('.')}`, label, axis: 'y', onDrop: (source, to) => p.onDrop(source.data as Dragged, [...above, to]),
    // A section holds columns, and columns hold no sections.
    accepts: (d) => !p.disabled && isDragged(d) && (above.length === 0 || !(d.kind === 'new component' && d.tool === 'RegionContainer')),
  });
  return (
    <div {...dropProps} className={cx('fb-screen-list', ready && 'lb-region_ready')}>
      {list.map((f, i) => <div key={nameOf(f) || i}>{isOver && index === i ? <DropLine /> : null}<Placed field={f} spot={[...above, i]} {...p} /></div>)}
      {list.length ? isOver && index === list.length ? <DropLine /> : null : <EmptyRegion over={isOver}>Drag Components Here</EmptyRegion>}
    </div>
  );
}

function Placed({ field, spot, ...p }: CanvasParts & { readonly field: JsonObject; readonly spot: Spot }) {
  const name = nameOf(field);
  const { itemProps, handleProps, dragging } = useDraggable<Dragged>({ id: `component ${name}`, data: { kind: 'component', name }, label: componentTitle(field) }, p.disabled);
  return (
    <div {...itemProps} className={cx('lb-placed', dragging && 'lb-placed_moving')} data-component={name} data-spot={spot.join('.')}>
      <CanvasItem label={name} selected={p.chosen === name} handle={p.disabled ? undefined : handleProps} onSelect={() => p.onChoose(name)} onDelete={p.disabled ? undefined : () => p.onDelete(spot)}>
        <Drawn field={field} spot={spot} {...p} />
      </CanvasItem>
      {visibilityOf(field) ? <span className="fb-screen-eye"><Icon name="utility:hide" size="xx-small" title="Shown only when its conditions are met" /></span> : null}
    </div>
  );
}

/** A still picture of the component; it can't be filled in here. */
function Drawn({ field, spot, ...p }: CanvasParts & { readonly field: JsonObject; readonly spot: Spot }): ReactNode {
  const { scope } = useEditor();
  const type = text(field['fieldType']);
  const label = <span className="slds-form-element__label">{field['isRequired'] === true && field['dataType'] !== 'Boolean' ? <abbr className="slds-required">*</abbr> : null}{text(field['fieldText']) || nameOf(field)}</span>;
  if (type === 'DisplayText') return text(field['fieldText']) ? <RichText html={text(field['fieldText'])} pictures="any" /> : <p className="lb-weak">[{nameOf(field)}]</p>;
  if (type === 'RegionContainer') {
    return (
      <div className="fb-screen-section">{field['regionContainerType'] === 'SectionWithoutHeader' ? null : <h3 className="fb-screen-title">{text(field['fieldText'])}</h3>}
        <div className="fb-screen-columns">{objects(field['fields']).map((c, i) => <Fields key={nameOf(c) || i} list={objects(c['fields'])} above={[...spot, i]} label={`Column ${i + 1}`} {...p} />)}</div>
      </div>
    );
  }
  if (type === 'InputField' && field['dataType'] === 'Boolean') return <span className="fb-still-row"><span className="fb-still-tick" />{label}</span>;
  if (type === 'RadioButtons' || type === 'MultiSelectCheckboxes') {
    const choices = Array.isArray(field['choiceReferences']) ? field['choiceReferences'].map(String).filter(Boolean) : [];
    const words = (c: string): string => { const r = scope.program.resources.get(c); return r?.kind === 'choices' ? r.node.choiceText : `{${c}}`; };
    return <>{label}{choices.map((c) => <span key={c} className="fb-still-row"><span className={type === 'RadioButtons' ? 'fb-still-dot' : 'fb-still-tick'} />{words(c)}</span>)}</>;
  }
  if (type === 'InputField' || type === 'LargeTextArea' || type === 'DropdownBox' || type === 'MultiSelectPicklist') {
    return <>{label}<span className={cx('fb-still-box', type === 'LargeTextArea' && 'fb-still-box_tall')}>{type === 'DropdownBox' ? <Icon name="utility:down" size="xx-small" /> : null}</span></>;
  }
  if (isPart(field)) {
    return <><span className="slds-form-element__label">{inputOf(field, 'required')?.['booleanValue'] === true ? <abbr className="slds-required">*</abbr> : null}{componentTitle(field)}</span><StillPart field={field} /></>;
  }
  return <p>{screenToolOf(field)?.label ?? type}<span className="lb-weak">({nameOf(field)})</span></p>;
}

export function ScreenSettings({ node, disabled, change }: { readonly node: JsonObject; readonly disabled: boolean; readonly change: (node: JsonObject, key?: string) => void }) {
  const [open, setOpen] = useState<string[]>(['screen', 'header', 'footer']);
  const button = (key: string, label: string, standard: string) => <Input label={label} disabled={disabled} placeholder={`Standard: ${standard}`} value={text(node[key])} onChange={(v) => change(put(node, key, v || undefined), key)} />;
  const footer = (
    <>
      {button('nextOrFinishButtonLabel', 'Next or Finish Button Label', 'Next or Finish')}
      <Checkbox label="Show Previous button" disabled={disabled} checked={node['allowBack'] !== false} onChange={(v) => change({ ...node, allowBack: v })} />
      {node['allowBack'] === false ? null : button('backButtonLabel', 'Previous Button Label', 'Previous')}
    </>
  );
  return (
    <Accordion multiple open={open} onChange={setOpen} sections={[
      { id: 'screen', label: 'Screen Properties', content: (
        <div className="lb-form">
          <NameInput owner={node} disabled={disabled} onLabel={(v) => change({ ...node, label: v }, 'label')} />
          <Textarea label="Description" rows={2} disabled={disabled} value={text(node['description'])} onChange={(v) => change(put(node, 'description', v || undefined), 'description')} />
        </div>
      ) },
      { id: 'header', label: 'Configure Header', content: (
        <div className="lb-form">
          <Checkbox label="Show Header" disabled={disabled} checked={node['showHeader'] !== false} onChange={(v) => change({ ...node, showHeader: v })} />
          <Textarea label="Help Text" rows={2} disabled={disabled} value={text(node['helpText'])} onChange={(v) => change(put(node, 'helpText', v || undefined), 'help')} />
        </div>
      ) },
      { id: 'footer', label: 'Configure Footer', content: (
        <div className="lb-form">
          <Checkbox label="Show Footer" disabled={disabled} checked={node['showFooter'] !== false} onChange={(v) => change({ ...node, showFooter: v })} />
          {node['showFooter'] === false ? null : footer}
        </div>
      ) },
    ]} />
  );
}

/** In the panel at the right of the canvas: the screen's name, what is on it, and the way into its editor. */
export function ScreenSummary({ node, onOpen }: { readonly node: JsonObject; readonly onOpen: () => void }) {
  const fields = objects(node['fields']);
  return (
    <section className="fb-part lb-form">
      <h3>Components</h3>
      {fields.length ? <ul className="lb-bullets">{fields.map((f, i) => <li key={nameOf(f) || i}>{componentTitle(f)} <span className="lb-weak">({screenToolOf(f)?.label ?? text(f['fieldType'])})</span></li>)}</ul> : <p className="lb-weak">{labelOf(node)} is empty.</p>}
      <div><Button variant="brand" onClick={onOpen}>Edit Screen</Button></div>
    </section>
  );
}
