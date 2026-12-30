import { useEffect, useMemo, useState } from 'react';
import { BuilderHeader, BuilderToolbar, Button, ButtonIcon, Combobox, DragArea, Modal, RecordField, useToast } from '../../../ui';
import type { OpenDesign } from '../../api/client';
import { DesignTable } from '../../designs/DesignTable';
import { apiNameProblem, layoutNameTaken, partName } from '../../designs/names';
import { LockedNotice, NameFields } from '../../designs/windows';
import { type FieldDef, type LayoutBody, type LayoutRelatedList, type ObjectDef } from '../../engine';
import { useDescribe, useDesigns, useSession } from '../../frame/context';
import { useAskToClose, useDiffers, useGo, useUnsaved } from '../../frame/leave';
import { pathTo } from '../../frame/routes';
import { useActionChoices } from '../../pages/editor/preview';
import { AssignmentWindow, layoutInUse } from '../Assignment';
import { Opened, SaveError, Tick, useGoSaved, useOpenDesign, useSaveDesign } from '../shared';
import { LayoutCanvas } from './Canvas';
import { actionType, categoriesOf, withEmail } from './categories';
import {
  addSection, appendSlot, layoutBody, layoutDraft, moveSection, mustStay, newSlot, placeAction, placeList, placeSlot, removeAction, removeList, removeSection, removeSlot, setBehavior, setList, setSection, slotIn, startLayout, startSection,
  type LayoutDraft, type SectionDraft, type Slot,
} from './model';
import { relatedChoices, relatedLabel } from './related';
import { sampleOf, type Dragged } from './SectionCanvas';
import { Trough } from './Trough';
import { useSteps } from './undo';
import { FieldWindow, LayoutWindow, ListWindow, SectionWindow } from './Windows';

interface PageProps { readonly object: ObjectDef }

export function PageLayoutsPage({ object }: PageProps) {
  const own = useOpenDesign({ kind: 'object', name: object.name });
  const layouts = useDesigns<LayoutBody>('layout', object.name);
  const [open, setOpen] = useState<'new' | 'assign' | null>(null);
  const close = (): void => setOpen(null);
  const used = own.data && layouts.data ? layoutInUse(own.data.body['layoutAssignment'], layouts.data) : null;
  return (
    <>
      <DesignTable<LayoutBody> kind="layout" object={object.name} over={null} title="Page Layouts" onNew={() => setOpen('new')}
        intro={own.data ? <Button disabled={own.data.locked} onClick={() => { layouts.reload(); setOpen('assign'); }}>Page Layout Assignment</Button> : null}
        columns={[{ id: 'used', label: 'Used by the App', noMenu: true, width: 120, text: (d) => (partName(d.name) === used ? 'Used by the App' : ''), render: (d) => <Tick on={partName(d.name) === used} label="Used by the app" /> }]} />
      {open === 'new' ? <NewLayoutWindow object={object} onClose={close} /> : null}
      {open === 'assign' && own.data ? (
        <AssignmentWindow design={own.data} names="layoutAssignment" title="Page Layout Assignment" label="Page Layout Used by the App" now={used} onClose={close} onSaved={() => { close(); own.reload(); }}
          about={`Every ${object.label} page takes its fields, buttons and related lists from this layout, for everyone. Other layouts wait until they are chosen here.`}
          options={(layouts.data ?? []).filter((l) => l.activeVersion !== null).map((l) => ({ value: partName(l.name), label: l.label }))} />
      ) : null}
    </>
  );
}

function NewLayoutWindow({ object, onClose }: PageProps & { readonly onClose: () => void }) {
  const layouts = useDesigns<LayoutBody>('layout', object.name).data ?? [];
  const goSaved = useGoSaved();
  const { busy, error, save } = useSaveDesign();
  const [to, setTo] = useState({ label: '', name: '' });
  const [from, setFrom] = useState<string | null>(null);
  const describe = useDescribe(object.name);
  const [tried, setTried] = useState(false);
  const twice = layoutNameTaken(to.label, layouts);
  const create = (): void => {
    setTried(true);
    if (!describe || !to.label.trim() || twice || apiNameProblem(to.name)) return;
    const start = layouts.find((l) => l.name === from)?.body ?? { layoutSections: [], relatedLists: [] };
    const body = from ? start : layoutBody(startLayout(describe), start);
    save({ kind: 'layout', name: `${object.name}.${to.name}`, label: to.label.trim(), body: body as never, baseVersion: null }, (made) => goSaved(pathTo('objects', object.name, 'page-layouts', partName(made.name))));
  };
  const { close } = useAskToClose(useDiffers(to, from), onClose);
  return (
    <Modal title="Create New Page Layout" requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy || !describe} onClick={create}>Save</Button></>}>
      <div className="lb-form">
        <SaveError error={error ?? (tried ? twice : null)} />
        <Combobox label="Existing Page Layout" noneOption hint="The new layout starts as a copy of this one." options={layouts.map((l) => ({ value: l.name, label: l.label }))} value={from} onChange={setFrom} />
        <NameFields labelLabel="Page Layout Name" label={to.label} name={to.name} showProblems={tried} onChange={setTo} />
      </div>
    </Modal>
  );
}

/** The page layout editor, over the whole screen. */
export function PageLayoutPage({ object, name }: PageProps & { readonly name: string }) {
  const loaded = useOpenDesign<LayoutBody>({ kind: 'layout', name: `${object.name}.${name}` });
  return <Opened of={loaded}>{(design) => <Editor key={design.id} object={object} opened={design} />}</Opened>;
}

type Open = { readonly what: 'field'; readonly slot: Slot } | { readonly what: 'section'; readonly section: SectionDraft } | { readonly what: 'list'; readonly list: LayoutRelatedList } | { readonly what: 'layout' } | { readonly what: 'preview' };
interface Doc { readonly label: string; readonly layout: LayoutDraft }

function Editor({ object, opened }: PageProps & { readonly opened: OpenDesign<LayoutBody> }) {
  const go = useGo();
  const goSaved = useGoSaved();
  const toast = useToast();
  const { objects, labels } = useSession();
  const describe = useDescribe(object.name);
  const layouts = useDesigns('layout', object.name).data ?? [];
  const choices = withEmail(useActionChoices(object.name), labels);
  const [design, setDesign] = useState(opened);
  const [first] = useState<Doc>(() => ({ label: opened.label, layout: layoutDraft(opened.body) }));
  const [saved, setSaved] = useState(first);
  const steps = useSteps(first);
  const { now } = steps;
  const [open, setOpen] = useState<Open | null>(null);
  const { busy, error, save } = useSaveDesign();
  const locked = design.locked;
  const dirty = now !== saved;
  useUnsaved(dirty);
  const related = useMemo(() => relatedChoices(describe, objects), [describe, objects]);
  const fields = describe?.fields ?? [];
  const fieldOf = (n: string): FieldDef | undefined => fields.find((f) => f.name === n);
  const actionOf = (n: string) => choices.find((c) => c.name === n);
  const list = pathTo('objects', object.name, 'page-layouts');

  const edit = (change: (d: LayoutDraft) => LayoutDraft): void => steps.change((doc) => { const layout = change(doc.layout); return layout === doc.layout ? doc : { ...doc, layout }; });
  const behaviorOf = (name: string): Slot => { const f = fieldOf(name); return newSlot(name, f?.required ? 'Required' : f && !f.updateable && !f.createable ? 'Readonly' : 'Edit'); };
  const slotFor = (d: LayoutDraft, dragged: Dragged): Slot | null => (dragged.what === 'field' ? behaviorOf(dragged.field) : dragged.what === 'space' ? newSlot(null) : dragged.what === 'slot' ? slotIn(d, dragged.id) ?? null : null);
  const placeNamed = (dragged: Dragged, index: number): void => {
    if (dragged.what === 'action') edit((d) => placeAction(d, { name: dragged.name, type: actionType(actionOf(dragged.name)) }, index));
    if (dragged.what === 'list') edit((d) => placeList(d, d.lists.find((l) => l.relatedList === dragged.name) ?? { relatedList: dragged.name }, index));
    if (dragged.what === 'section') {
      if (dragged.id) edit((d) => moveSection(d, dragged.id!, index));
      else { const section: SectionDraft = { ...startSection(), tabOrder: 'leftRight' }; edit((d) => addSection(d, section, index)); setOpen({ what: 'section', section }); }
    }
  };
  const dropSection = (section: SectionDraft): void => {
    const kept = section.columns.flat().map((s) => (s.field ? fieldOf(s.field) : undefined)).filter((f) => f !== undefined).filter(mustStay);
    if (kept.length) toast({ variant: 'error', title: `This section holds ${kept.map((f) => f.label).join(', ')}, which every page layout needs. Move ${kept.length > 1 ? 'them' : 'it'} to another section first.` });
    else edit((d) => removeSection(d, section.id));
  };
  const add = (dragged: Dragged): void => {
    if (dragged.what === 'field' || dragged.what === 'space') edit((d) => { const slot = slotFor(d, dragged); return slot ? appendSlot(d, slot) : d; });
    else placeNamed(dragged, dragged.what === 'action' ? now.layout.actions.length : dragged.what === 'list' ? now.layout.lists.length : 0);
  };
  const store = (then: 'stay' | 'close'): void => {
    const doc = now;
    save({ kind: 'layout', name: design.name, label: doc.label, body: layoutBody(doc.layout, design.body), baseVersion: design.version }, (next) => {
      setDesign({ ...design, ...next, body: next.body as unknown as LayoutBody });
      setSaved(doc);
      toast({ variant: 'success', title: `The page layout "${doc.label}" was saved.` });
      if (then === 'close') goSaved(list);
    });
  };

  const { undo, redo } = steps;
  useEffect(() => {
    if (open || locked) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || (e.target as Element).closest('input, textarea')) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      if (key === 'y' || (key === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, locked, undo, redo]);

  const close = (): void => setOpen(null);
  return (
    <div className="lb-builder ob-layout">
      <BuilderHeader name="Page Layout" icon="utility:layout" backLabel={`Back to ${object.label} Page Layouts`} onBack={() => go(list)} title={now.label}
        menus={[{ id: 'layouts', label: 'Layouts', items: layouts.map((l) => ({ id: l.name, label: l.label, checked: l.name === design.name, onSelect: () => { if (l.name !== design.name) go(pathTo('objects', object.name, 'page-layouts', partName(l.name))); } })) }]} />
      <BuilderToolbar label="Page layout tools"
        start={<><Button variant="brand" disabled={locked || busy || !dirty} onClick={() => store('close')}>Save</Button><Button disabled={locked || busy || !dirty} onClick={() => store('stay')}>Quick Save</Button>
          <Button onClick={() => setOpen({ what: 'preview' })}>Preview</Button><Button onClick={() => go(list)}>Cancel</Button></>}
        center={<><ButtonIcon icon="utility:undo" label="Undo" disabled={!steps.canUndo} onClick={undo} /><ButtonIcon icon="utility:redo" label="Redo" disabled={!steps.canRedo} onClick={redo} /></>}
        end={<Button disabled={locked} onClick={() => setOpen({ what: 'layout' })}>Layout Properties</Button>} />
      <DragArea>
        <main className="ob-layout-body">
          {locked ? <LockedNotice design={design} /> : <Trough categories={categoriesOf(now.layout, fields, choices, related, object.name)} onAdd={add} />}
          <SaveError error={error} />
          <LayoutCanvas object={object} draft={now.layout} describe={describe} fieldOf={fieldOf} disabled={locked} actionLabel={(n) => actionOf(n)?.label ?? partName(n)} listLabel={(n) => relatedLabel(n, related)}
            onDrop={(dragged, section, column, index) => edit((d) => { const slot = slotFor(d, dragged); return slot ? placeSlot(d, slot, section, column, index) : d; })}
            onRemove={(slot) => edit((d) => removeSlot(d, slot.id))} onProperties={(slot) => setOpen({ what: 'field', slot })} onSection={(section) => setOpen({ what: 'section', section })} onRemoveSection={dropSection}
            onPlaceSection={(id, index) => placeNamed({ what: 'section', id }, index)} onPlaceAction={(n, index) => placeNamed({ what: 'action', name: n }, index)} onRemoveAction={(n) => edit((d) => removeAction(d, n))}
            onPlaceList={(n, index) => placeNamed({ what: 'list', name: n }, index)} onList={(l) => setOpen({ what: 'list', list: l })} onRemoveList={(n) => edit((d) => removeList(d, n))} />
        </main>
      </DragArea>
      {open?.what === 'field' ? <FieldWindow slot={open.slot} field={fieldOf(open.slot.field!)} onClose={close} onDone={(b) => { edit((d) => setBehavior(d, open.slot.id, b)); close(); }} /> : null}
      {open?.what === 'section' ? <SectionWindow section={open.section} onClose={close} onDone={(s) => { edit((d) => setSection(d, s)); close(); }} /> : null}
      {open?.what === 'list' ? <ListWindow list={open.list} label={relatedLabel(open.list.relatedList, related)} onClose={close} onDone={(l) => { edit((d) => setList(d, l)); close(); }} /> : null}
      {open?.what === 'layout' ? <LayoutWindow label={now.label} problemOf={(label) => layoutNameTaken(label, layouts.filter((l) => l.name !== design.name))} onClose={close} onDone={(label) => { steps.change((doc) => (doc.label === label ? doc : { ...doc, label })); close(); }} /> : null}
      {open?.what === 'preview' ? <PreviewWindow object={object} draft={now.layout} fieldOf={fieldOf} onClose={close} /> : null}
    </div>
  );
}

interface PreviewProps extends PageProps {
  readonly draft: LayoutDraft;
  readonly fieldOf: (name: string) => FieldDef | undefined;
  readonly onClose: () => void;
}
/** The layout with made-up values. */
function PreviewWindow({ object, draft, fieldOf, onClose }: PreviewProps) {
  return (
    <Modal title={`${object.label} Layout Preview`} size="large" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      {draft.sections.map((s) => (
        <section key={s.id} aria-label={s.label}>
          {s.onDetail ? <h3 className="ob-bar">{s.label}</h3> : null}
          <div className={s.columns.length === 1 ? 'ob-section-columns ob-section-columns_one' : 'ob-section-columns'}>
            {s.columns.map((slots, i) => <div key={i}>{slots.map((slot) => (slot.field ? <RecordField key={slot.id} label={fieldOf(slot.field)?.label ?? slot.field} helpText={fieldOf(slot.field)?.helpText ?? undefined}>{sampleOf(fieldOf(slot.field))}</RecordField> : <div key={slot.id} className="ob-preview-space" />))}</div>)}
          </div>
        </section>
      ))}
    </Modal>
  );
}
