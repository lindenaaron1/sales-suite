import { useState } from 'react';
import { Button, DualListbox, useToast } from '../../../ui';
import type { OpenDesign } from '../../api/client';
import { DesignTable } from '../../designs/DesignTable';
import { apiNameProblem, partName } from '../../designs/names';
import { CloneWindow, DeleteWindow, NameFields, VersionsWindow } from '../../designs/windows';
import type { CompactLayoutBody, JsonObject, ObjectDef } from '../../engine';
import { useDescribe, useDesigns, useMoment, usePersonName } from '../../frame/context';
import { useAskToLeave, useGo, useUnsaved } from '../../frame/leave';
import { pathTo } from '../../frame/routes';
import { AssignmentWindow } from '../Assignment';
import { Facts, fieldOptions, Opened, SetupCard, Tick, useDraftOf, useGoSaved, useOpenDesign, useSaveDesign } from '../shared';

const MAX_FIELDS = 10;
const HELP = "A compact layout holds the key fields of a record. They stand at the top of its page. You can choose up to ten fields and put them in order.";

interface PageProps { readonly object: ObjectDef }
const primaryOf = (body: JsonObject | undefined): string => (typeof body?.['compactLayoutAssignment'] === 'string' ? body['compactLayoutAssignment'] : 'System_Default');

/** The compact layouts of the object, and which one is its primary. */
export function CompactLayoutsPage({ object }: PageProps) {
  const go = useGo();
  const own = useOpenDesign({ kind: 'object', name: object.name });
  const [assigning, setAssigning] = useState(false);
  const layouts = useDesigns('compactLayout', object.name);
  const primary = primaryOf(own.data?.body);
  const options = (layouts.data ?? []).map((l) => ({ value: partName(l.name), label: l.label }));
  if (!options.some((o) => o.value === 'System_Default')) options.unshift({ value: 'System_Default', label: 'System Default' });
  return (
    <>
      <DesignTable<CompactLayoutBody> kind="compactLayout" object={object.name} over={null} title="Compact Layouts" onNew={() => go(pathTo('objects', object.name, 'compact-layouts', 'new'))}
        intro={own.data ? <Button onClick={() => { layouts.reload(); setAssigning(true); }}>Compact Layout Assignment</Button> : null}
        columns={[{ id: 'primary', label: 'Primary', noMenu: true, width: 90, text: (d) => (partName(d.name) === primary ? 'Primary' : ''), render: (d) => <Tick on={partName(d.name) === primary} label="Primary" /> }]} />
      {assigning && own.data ? (
        <AssignmentWindow design={own.data} names="compactLayoutAssignment" title="Compact Layout Assignment" label="Primary Compact Layout" about={`The primary compact layout gives the fields at the top of every ${object.label} page.`}
          options={options} now={primary} onClose={() => setAssigning(false)} onSaved={() => { setAssigning(false); own.reload(); }} />
      ) : null}
    </>
  );
}

/** One compact layout: first what is in it, then Edit. */
export function CompactLayoutPage({ object, name }: PageProps & { readonly name: string }) {
  const isNew = name === 'new';
  const loaded = useOpenDesign<CompactLayoutBody>(isNew ? null : { kind: 'compactLayout', name: `${object.name}.${name}` });
  const [editing, setEditing] = useState(false);
  if (isNew) return <Editor object={object} design={null} onDone={() => undefined} />;
  return <Opened of={loaded}>{(design) => (editing && !design.locked ? <Editor object={object} design={design} onDone={(saved) => { setEditing(false); if (saved) loaded.reload(); }} /> : <Detail object={object} design={design} onEdit={() => setEditing(true)} onChanged={loaded.reload} />)}</Opened>;
}

interface DetailProps extends PageProps {
  readonly design: OpenDesign<CompactLayoutBody>;
  readonly onEdit: () => void;
  readonly onChanged: () => void;
}
function Detail({ object, design, onEdit, onChanged }: DetailProps) {
  const goSaved = useGoSaved();
  const describe = useDescribe(object.name);
  const person = usePersonName();
  const moment = useMoment();
  const [open, setOpen] = useState<'clone' | 'delete' | 'versions' | null>(null);
  const list = pathTo('objects', object.name, 'compact-layouts');
  const labelOf = (f: string): string => describe?.fields.find((x) => x.name === f)?.label ?? f;
  const close = (): void => setOpen(null);
  return (
    <SetupCard over={`${object.label} Compact Layout`} title={design.label} back={{ label: `${object.label} Compact Layouts`, to: list }} design={design}
      actions={<><Button disabled={design.locked} onClick={onEdit}>Edit</Button><Button onClick={() => setOpen('clone')}>Clone</Button><Button disabled={design.locked} onClick={() => setOpen('delete')}>Delete</Button><Button onClick={() => setOpen('versions')}>Versions</Button></>}>
      <Facts title="Compact Layout Detail" rows={[
        ['Label', design.label], ['Object Name', object.label], ['API Name', partName(design.name)], ['Included Fields', <ol key="f" className="ob-plain">{(design.body.fields ?? []).map((f) => <li key={f}>{labelOf(f)}</li>)}</ol>],
        ['Modified By', `${person(design.updatedBy)}, ${moment(design.updatedAt)}`],
      ]} />
      {open === 'clone' ? <CloneWindow design={design} onClose={close} onDone={(made) => { close(); if (made) goSaved(pathTo('objects', object.name, 'compact-layouts', partName(made.name))); }} /> : null}
      {open === 'delete' ? <DeleteWindow design={design} onClose={close} onDone={() => goSaved(list)} /> : null}
      {open === 'versions' ? <VersionsWindow design={design} onClose={close} onRestored={() => { close(); onChanged(); }} /> : null}
    </SetupCard>
  );
}

interface EditorProps extends PageProps {
  readonly design: OpenDesign<CompactLayoutBody> | null;
  readonly onDone: (saved: boolean) => void;
}
function Editor({ object, design, onDone }: EditorProps) {
  const go = useGo();
  const ask = useAskToLeave();
  const goSaved = useGoSaved();
  const toast = useToast();
  const describe = useDescribe(object.name);
  const { busy, error, save } = useSaveDesign();
  const { draft, set, dirty } = useDraftOf({ label: design?.label ?? '', name: design ? partName(design.name) : '', fields: design?.body.fields ?? [] as readonly string[] }, `${design?.version ?? 0}`);
  const [tried, setTried] = useState(false);
  useUnsaved(dirty);
  const list = pathTo('objects', object.name, 'compact-layouts');
  const submit = (): void => {
    setTried(true);
    if (!draft.label.trim() || (!design && apiNameProblem(draft.name)) || draft.fields.length === 0) return;
    const label = draft.label.trim();
    save({ kind: 'compactLayout', name: design?.name ?? `${object.name}.${draft.name}`, label, body: { ...(design?.body as JsonObject | undefined), label, fields: [...draft.fields] }, baseVersion: design?.version ?? null }, (saved) => {
      toast({ variant: 'success', title: `The compact layout "${label}" was saved.` });
      if (design) onDone(true);
      else goSaved(pathTo('objects', object.name, 'compact-layouts', partName(saved.name)));
    });
  };
  const buttons = <><Button variant="brand" disabled={busy || !dirty} onClick={submit}>Save</Button><Button disabled={busy} onClick={() => (design ? ask(() => onDone(false)) : go(list))}>Cancel</Button></>;
  return (
    <SetupCard title={`${design ? 'Edit' : 'New'} ${object.label} Compact Layout`} back={{ label: `${object.label} Compact Layouts`, to: list }} actions={buttons} error={error}>
      <p>{HELP}</p>
      <h3 className="ob-bar">Enter Compact Layout Information</h3>
      <div className="lb-form ob-narrow"><NameFields nameLabel="Name" label={draft.label} name={draft.name} nameLocked={design ? 'The name stays as it is.' : null} showProblems={tried} onChange={(next) => set((d) => ({ ...d, ...next }))} /></div>
      <h3 className="ob-bar">Select Compact Layout Fields</h3>
      <DualListbox label="Compact Layout Fields" hideLabel availableLabel="Available Fields" selectedLabel="Selected Fields" rows={10} max={MAX_FIELDS} options={fieldOptions((describe?.fields ?? []).filter((f) => f.type !== 'encryptedstring'))} value={draft.fields}
        error={tried && draft.fields.length === 0 ? 'Select at least one field.' : null} hint={`The first field is the title. ${draft.fields.length} of ${MAX_FIELDS} selected.`} onChange={(fields) => set((d) => ({ ...d, fields }))} />
      <footer className="ob-foot ob-buttons">{buttons}</footer>
    </SetupCard>
  );
}
