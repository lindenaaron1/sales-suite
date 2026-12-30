import { useState } from 'react';
import { Button, Combobox, DragArea, Icon, ICON_NAMES, iconOr, InlineAlert, Input, Textarea, useToast } from '../../../ui';
import type { OpenDesign } from '../../api/client';
import { apiNameFrom, apiNameProblem, partName } from '../../designs/names';
import { DeleteWindow, NameFields, VersionsWindow } from '../../designs/windows';
import { actionSettings, type ActionSettingDef, type FieldDef, type ObjectDef } from '../../engine';
import { useDescribe, useDesigns } from '../../frame/context';
import { useGo, useUnsaved } from '../../frame/leave';
import { pathTo } from '../../frame/routes';
import { FlowChoice, ObjectChoice } from '../../pages/editor/choices';
import { fieldTiles, SPACE } from '../layouts/categories';
import { appendSlot, fieldsIn, newSlot, placeSlot, removeSlot, setBehavior, slotIn, withColumns, type SectionDraft, type Slot } from '../layouts/model';
import { SectionColumns, type Dragged } from '../layouts/SectionCanvas';
import { Trough } from '../layouts/Trough';
import { fieldOptions, Opened, SetupCard, useDraftOf, useGoSaved, useObjectLabels, useOpenDesign, useSaveDesign } from '../shared';
import { ACTION_TYPES, actionBody, actionDraft, actionProblems, hasLayout, layoutFields, makesRecord, STANDARD_LABELS, standardLabel, type ActionDraft, type ActionType, type QuickActionBody } from './model';
import { Presets } from './Presets';

interface PageProps { readonly object: ObjectDef }

/** "New Action", and the page of one: what it does, its layout, and the values it fills in. */
export function ActionPage({ object, name }: PageProps & { readonly name: string }) {
  const loaded = useOpenDesign<QuickActionBody>(name === 'new' ? null : { kind: 'quickAction', name: `${object.name}.${name}` });
  if (name === 'new') return <Editor object={object} design={null} onSaved={() => undefined} />;
  return <Opened of={loaded}>{(design) => <Editor key={design.version} object={object} design={design} onSaved={loaded.reload} />}</Opened>;
}

const ICONS = [...ICON_NAMES.standard.map((n) => `standard:${n}` as const), ...ICON_NAMES.custom.map((n) => `custom:${n}` as const)].map((n) => ({ value: n, label: n.replace(/^\w+:/, '').replace(/_/g, ' '), icon: n }));

interface EditorProps extends PageProps {
  readonly design: OpenDesign<QuickActionBody> | null;
  readonly onSaved: () => void;
}
function Editor({ object, design, onSaved }: EditorProps) {
  const go = useGo();
  const goSaved = useGoSaved();
  const toast = useToast();
  const labelOf = useObjectLabels();
  const { busy, error, save } = useSaveDesign();
  const [start] = useState(() => actionDraft(design?.label ?? '', design ? partName(design.name) : '', design?.body ?? { type: 'Create' }, object.name));
  const { draft: d, set, dirty } = useDraftOf<ActionDraft>(start, `${design?.version ?? 0}`);
  const [tried, setTried] = useState(false);
  const [open, setOpen] = useState<'delete' | 'versions' | null>(null);
  useUnsaved(dirty);
  const target = makesRecord(d.type) ? d.targetObject : object.name;
  const describe = useDescribe(target);
  const fields = describe?.fields ?? [];
  const settings = actionSettings(d.type);
  const locked = design?.locked === true;
  const presetsLocked = design?.lockedParts?.find((p) => p.path.startsWith('fieldOverrides'))?.reason ?? null;
  const problems = tried ? actionProblems(d) : {};
  const list = pathTo('objects', object.name, 'actions');
  const change = (more: Partial<ActionDraft>): void => set((now) => ({ ...now, ...more }));
  // What was laid out for another object does not fit this one.
  const setTarget = (more: Partial<ActionDraft>): void => change({ ...more, targetParentField: null, presets: [], layout: { ...d.layout, columns: d.layout.columns.map(() => []) } });
  const required = fields.filter((f) => f.required && f.createable && f.type !== 'boolean');

  const submit = (): void => {
    setTried(true);
    if (Object.keys(actionProblems(d)).length || (!design && apiNameProblem(d.name))) return;
    // A new "Create" action starts with the fields that always need a value.
    const empty = !design && d.type === 'Create' && d.layout.columns.every((c) => c.length === 0);
    const full = empty ? { ...d, layout: { ...d.layout, columns: [required.map((f) => newSlot(f.name, 'Required')), ...d.layout.columns.slice(1)] } } : d;
    save({ kind: 'quickAction', name: design?.name ?? `${object.name}.${d.name}`, label: d.label.trim(), body: actionBody(full, object.name, design?.body ?? null), baseVersion: design?.version ?? null }, (saved) => {
      toast({ variant: 'success', title: `The action "${saved.label}" was saved.`, ...(!design && { message: 'Add it to a page layout or a page to show it.' }) });
      if (design) onSaved();
      else goSaved(pathTo('objects', object.name, 'actions', partName(saved.name)));
    });
  };
  const buttons = locked ? <Button onClick={() => setOpen('versions')}>Versions</Button> : (
    <>
      <Button variant="brand" disabled={busy || !dirty} onClick={submit}>Save</Button>
      {design ? <><Button onClick={() => setOpen('versions')}>Versions</Button>{design.lockedParts?.length ? null : <Button onClick={() => setOpen('delete')}>Delete</Button>}</> : null}
      <Button disabled={busy} onClick={() => go(list)}>Cancel</Button>
    </>
  );
  const setNames = (next: { readonly label: string; readonly name: string }): void => change(next);
  const lookups = fields.filter((f) => f.type === 'reference' && f.referenceTo?.includes(object.name));
  return (
    <SetupCard over={`${object.label} Action`} title={design?.label ?? 'New Action'} back={{ label: `${object.label} Buttons, Links, and Actions`, to: list }} actions={buttons} design={design} error={error}>
      <h3 className="ob-bar">Action Information</h3>
      <div className="lb-form ob-narrow">
        <Input label="Object Name" disabled value={object.label} onChange={() => undefined} />
        <Combobox label="Action Type" required disabled={design !== null} options={ACTION_TYPES} value={d.type} onChange={(type) => type && setTarget({ type: type as ActionType, targetObject: type === 'Create' ? null : type === 'LogACall' ? 'Task' : object.name })} />
        {d.type === 'Create' ? <ObjectChoice label="Target Object" required disabled={design !== null} value={d.targetObject} error={problems.targetObject ?? null} onChange={(targetObject) => setTarget({ targetObject })} /> : null}
        {makesRecord(d.type) && lookups.length ? <Combobox label="Relationship Field" noneOption disabled={locked} hint={`The new record is linked to the ${object.label} through this field.`} options={fieldOptions(lookups)} value={d.targetParentField} onChange={(targetParentField) => change({ targetParentField })} /> : null}
        {d.type === 'Flow' ? <FlowChoice label="Automation" required disabled={locked} value={d.flow} error={problems.flow ?? null} onChange={(flow) => change({ flow })} /> : null}
        {design ? null : <Combobox label="Standard Label Type" noneOption options={STANDARD_LABELS.map((l) => ({ value: l, label: l }))} value={STANDARD_LABELS.find((l) => standardLabel(l, labelOf(target ?? object.name)) === d.label) ?? null} onChange={(l) => { if (!l) return; const label = standardLabel(l, labelOf(target ?? object.name)); change({ label, name: apiNameFrom(label) }); }} />}
        {locked ? null : <NameFields key={design ? 'edit' : 'new'} autoFocus={false} label={d.label} name={d.name} nameLabel="Name" nameLocked={design ? 'The name stays as it is. Use Rename in the list to change it.' : null} showProblems={tried} onChange={setNames} />}
        <Textarea label="Description" readOnly={locked} maxLength={1000} value={d.description} onChange={(description) => change({ description })} />
        {hasLayout(d.type) ? <Input label="Success Message" disabled={locked} maxLength={255} hint="Shows when the action has worked. Left empty, a standard message shows." value={d.successMessage} onChange={(successMessage) => change({ successMessage })} /> : null}
        <div className="ob-icon-choice"><Icon name={iconOr(d.icon, 'standard:actions_and_buttons')} size="small" /><Combobox label="Icon" searchable noneOption disabled={locked} options={ICONS} value={d.icon || null} onChange={(icon) => change({ icon: icon ?? '' })} /></div>
      </div>
      {settings.length ? (
        <>
          <h3 className="ob-bar">What the Window Does</h3>
          <div className="lb-form ob-narrow">{settings.map((s) => <Setting key={s.name} def={s} disabled={locked} value={d.settings[s.name] ?? s.default} onChange={(value) => change({ settings: { ...d.settings, [s.name]: value } })} />)}</div>
        </>
      ) : null}
      {hasLayout(d.type) && design ? (
        <>
          <h3 className="ob-bar">Action Layout Editor</h3>
          <ActionLayout draft={d} fields={layoutFields(target, fields)} disabled={locked} onChange={(layout) => change({ layout })} />
          <h3 className="ob-bar">Predefined Field Values</h3>
          {presetsLocked ? <InlineAlert variant="info"><Icon name="utility:lock" size="xx-small" title="Locked" /> {presetsLocked}</InlineAlert> : null}
          <Presets value={d.presets} fields={fields} object={target ?? object.name} disabled={locked || presetsLocked !== null} error={problems.presets ?? null} onChange={(presets) => change({ presets })} />
        </>
      ) : hasLayout(d.type) ? <p className="lb-weak">After Save you choose the fields of the action and the values it fills in.</p> : null}
      <footer className="ob-foot ob-buttons">{buttons}</footer>
      {open === 'delete' && design ? <DeleteWindow design={design} onClose={() => setOpen(null)} onDone={() => goSaved(list)} /> : null}
      {open === 'versions' && design ? <VersionsWindow design={design} onClose={() => setOpen(null)} onRestored={() => { setOpen(null); onSaved(); }} /> : null}
    </SetupCard>
  );
}

function Setting({ def, value, disabled, onChange }: { readonly def: ActionSettingDef; readonly value: string; readonly disabled: boolean; readonly onChange: (value: string) => void }) {
  const field = useDescribe(def.valuesOf?.object ?? null)?.fields.find((f) => f.name === def.valuesOf?.field);
  const templates = useDesigns(def.template ? 'emailTemplate' : null).data;
  if (def.template) return <Combobox label={def.label} noneOption disabled={disabled} hint={def.help} options={(templates ?? []).filter((t) => t.ownerId === null || t.name === value).map((t) => ({ value: t.name, label: t.label }))} value={value || null} onChange={(v) => onChange(v ?? '')} />;
  if (!def.valuesOf) return <Input label={def.label} disabled={disabled} maxLength={255} hint={def.help} placeholder={def.default || undefined} value={value} onChange={onChange} />;
  return <Combobox label={def.label} required disabled={disabled} options={(field?.picklist ?? []).filter((p) => (p.active !== false || p.value === value) && !def.valuesOf?.except?.includes(p.value)).map((p) => ({ value: p.value, label: p.label }))} value={value} onChange={(v) => v && onChange(v)} />;
}

interface ActionLayoutProps {
  readonly draft: ActionDraft;
  readonly fields: readonly FieldDef[];
  readonly disabled: boolean;
  readonly onChange: (layout: ActionDraft['layout']) => void;
}
/** The action's window: which fields it asks for, in one or two columns. */
function ActionLayout({ draft, fields, disabled, onChange }: ActionLayoutProps) {
  const doc = { sections: [draft.layout as SectionDraft] };
  const put = (next: typeof doc): void => onChange(next.sections[0]!);
  const offered = fields.filter((f) => f.createable || f.updateable);
  const slotFor = (dragged: Dragged): Slot | null => (dragged.what === 'field' ? newSlot(dragged.field, fields.find((f) => f.name === dragged.field)?.required ? 'Required' : 'Edit') : dragged.what === 'space' ? newSlot(null) : dragged.what === 'slot' ? slotIn(doc, dragged.id) ?? null : null);
  const { columns } = draft.layout;
  return (
    <DragArea>
      {disabled ? null : <Trough categories={[{ id: 'fields', label: 'Fields', tiles: [SPACE, ...fieldTiles(offered, fieldsIn(doc))] }]} onAdd={(dragged) => { const slot = slotFor(dragged); if (slot) put(appendSlot(doc, slot)); }} />}
      <div className="ob-action-window">
        <div className="ob-card-head"><h4>{draft.label || 'Action'}</h4>{disabled ? null : <Button onClick={() => onChange(withColumns(draft.layout, columns.length === 1 ? 2 : 1))}>{columns.length === 1 ? 'Use Two Columns' : 'Use One Column'}</Button>}</div>
        <SectionColumns section={draft.layout} disabled={disabled} fieldOf={(n) => fields.find((f) => f.name === n)}
          onDrop={(dragged, section, column, index) => { const slot = slotFor(dragged); if (slot) put(placeSlot(doc, slot, section, column, index)); }} onRemove={(slot) => put(removeSlot(doc, slot.id))} onBehavior={(slot, behavior) => put(setBehavior(doc, slot.id, behavior))} />
      </div>
    </DragArea>
  );
}
