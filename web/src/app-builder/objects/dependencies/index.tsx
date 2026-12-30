import { useMemo, useState } from 'react';
import { Button, Card, Combobox, ConfirmModal, Illustration, InlineAlert, Spinner, useToast } from '../../../ui';
import type { OpenDesign } from '../../api/client';
import { useRequest } from '../../designs/windows';
import type { Design, FieldDef, JsonObject, ObjectDef } from '../../engine';
import { useApi, useDescribeLoad, useDesigns, useMoment, usePersonName } from '../../frame/context';
import { useGo, useUnsaved } from '../../frame/leave';
import { pathTo } from '../../frame/routes';
import { LossWindow, useSaveField } from '../fields/FieldWindows';
import { fieldOptions, Go, Opened, SetupCard, useDraftOf, useGoSaved, useOpenDesign } from '../shared';
import { MatrixEditor } from './MatrixEditor';
import { choiceProblem, matrixOf, mayControl, mayDepend, withDependency, withoutDependency, type Matrix } from './model';
import { PreviewWindow } from './PreviewWindow';

interface PageProps { readonly object: ObjectDef }
const listOf = (object: ObjectDef): string => pathTo('objects', object.name, 'field-dependencies');
const pageOf = (object: ObjectDef, dependent: string): string => pathTo('objects', object.name, 'field-dependencies', dependent);

/** "Field Dependencies" of an object: every picklist whose values depend on another field. */
export function DependenciesPage({ object }: PageProps) {
  const go = useGo();
  const person = usePersonName();
  const moment = useMoment();
  const { data: describe, error, reload } = useDescribeLoad(object.name);
  const designs = useDesigns('field', object.name);
  const [deleting, setDeleting] = useState<{ readonly field: FieldDef; readonly design: Design<JsonObject> } | null>(null);
  const fields = describe?.fields ?? [];
  const isThere = (name: string): boolean => fields.some((f) => f.name === name);
  const labelOf = (name: string): string => fields.find((f) => f.name === name)?.label ?? `${name} (no longer there)`;
  const dependent = fields.filter((f) => f.controllingField).sort((a, b) => labelOf(a.controllingField!).localeCompare(labelOf(b.controllingField!)) || a.label.localeCompare(b.label));
  return (
    <SetupCard title={`${object.label} Field Dependencies`} back={{ label: `${object.label} Fields`, to: pathTo('objects', object.name, 'fields') }} actions={<Button onClick={() => go(pageOf(object, 'new'))}>New</Button>} error={error ?? designs.error}>
      <p>With a dependency, the value of one field decides which values a picklist offers.</p>
      {describe && designs.data ? dependent.length === 0 ? <Illustration picture="none" title="No dependencies defined." /> : (
        <table className="lb-table" aria-label="Field Dependencies">
          <thead><tr><th scope="col">Action</th><th scope="col">Controlling Field</th><th scope="col">Dependent Field</th><th scope="col">Modified By</th></tr></thead>
          <tbody>{dependent.map((f) => {
            const design = designs.data!.find((d) => d.name === `${object.name}.${f.name}`);
            const locked = f.locked || !design;
            return (
              <tr key={f.name}>
                <td className="ob-row-actions">{locked ? null : <>{isThere(f.controllingField!) ? <Button variant="base" aria-label={`Edit ${f.label}`} onClick={() => go(pageOf(object, f.name))}>Edit</Button> : null}<Button variant="base" aria-label={`Delete ${f.label}`} onClick={() => setDeleting({ field: f, design })}>Del</Button></>}</td>
                <td>{labelOf(f.controllingField!)}</td>
                <th scope="row"><Go to={pageOf(object, f.name)}>{f.label}</Go></th>
                <td>{design ? `${person(design.updatedBy)}, ${moment(design.updatedAt)}` : ''}</td>
              </tr>
            );
          })}</tbody>
        </table>
      ) : error || designs.error ? <Button onClick={() => { reload(); designs.reload(); }}>Try again</Button> : <div className="lb-wait"><Spinner /></div>}
      {deleting ? <DeleteWindow {...deleting} controlling={labelOf(deleting.field.controllingField!)} onClose={() => setDeleting(null)} onDone={() => { setDeleting(null); reload(); designs.reload(); }} /> : null}
    </SetupCard>
  );
}

function DeleteWindow({ field, design, controlling, onClose, onDone }: { readonly field: FieldDef; readonly design: Design<JsonObject>; readonly controlling: string; readonly onClose: () => void; readonly onDone: () => void }) {
  const api = useApi();
  const toast = useToast();
  const { busy, error, run } = useRequest();
  const remove = (): void => void run(async () => {
    await api.save({ kind: 'field', name: design.name, label: design.label, body: withoutDependency(design.body), baseVersion: design.version, summary: `No longer depends on ${controlling}` });
    toast({ variant: 'success', title: `The dependency of "${field.label}" was deleted.` });
    onDone();
  });
  return (
    <ConfirmModal title="Delete Field Dependency" confirmLabel="Delete" destructive busy={busy} onCancel={onClose} onConfirm={remove}>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      <p>Are you sure? "{field.label}" will offer all its values, whatever "{controlling}" is. Both fields and the values on your records stay.</p>
    </ConfirmModal>
  );
}

/** `name`: the dependent field, or "new". */
export function DependencyPage({ object, name }: PageProps & { readonly name: string }) {
  const { data: describe, error, reload } = useDescribeLoad(object.name);
  const [chosen, setChosen] = useState<{ readonly controlling: string; readonly dependent: string } | null>(null);
  const isNew = name === 'new';
  const dependent = describe?.fields.find((f) => f.name === (isNew ? chosen?.dependent : name));
  const controllingName = isNew ? chosen?.controlling : dependent?.controllingField;
  const controlling = describe?.fields.find((f) => f.name === controllingName);
  const loaded = useOpenDesign(dependent ? { kind: 'field', name: `${object.name}.${dependent.name}` } : null);
  if (!describe) return <Card>{error ? <Illustration picture="none" title="This could not be opened." action={<Button onClick={reload}>Try again</Button>}>{error}</Illustration> : <div className="lb-wait"><Spinner /></div>}</Card>;
  if (isNew && !chosen) return <ChooseFields object={object} fields={describe.fields} onContinue={(c, d) => setChosen({ controlling: c, dependent: d })} />;
  if (dependent && controllingName && !controlling) return <Opened of={loaded}>{(design) => <GoneControlling object={object} dependent={dependent} controlling={controllingName} design={design} />}</Opened>;
  if (!dependent || !controlling) return <Card><Illustration picture="none" title="There is no such dependency.">It may have been deleted. <Go to={listOf(object)}>See the field dependencies of {object.label}</Go></Illustration></Card>;
  return <Opened of={loaded}>{(design) => <Editor object={object} controlling={controlling} dependent={dependent} design={design} isNew={isNew} />}</Opened>;
}

function GoneControlling({ object, dependent, controlling, design }: PageProps & { readonly dependent: FieldDef; readonly controlling: string; readonly design: OpenDesign }) {
  const go = useGo();
  const [deleting, setDeleting] = useState(false);
  return (
    <SetupCard over={`${object.label} Field Dependency`} title={dependent.label} back={{ label: `${object.label} Field Dependencies`, to: listOf(object) }} design={design}
      actions={design.locked ? undefined : <Button onClick={() => setDeleting(true)}>Delete</Button>}>
      <InlineAlert variant="warning">The controlling field "{controlling}" is no longer there, so "{dependent.label}" offers all its values. This dependency can only be deleted.</InlineAlert>
      {deleting ? <DeleteWindow field={dependent} design={design} controlling={controlling} onClose={() => setDeleting(false)} onDone={() => go(listOf(object))} /> : null}
    </SetupCard>
  );
}

function ChooseFields({ object, fields, onContinue }: { readonly object: ObjectDef; readonly fields: readonly FieldDef[]; readonly onContinue: (controlling: string, dependent: string) => void }) {
  const go = useGo();
  const [controlling, setControlling] = useState<string | null>(null);
  const [dependent, setDependent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const named = (name: string | null): FieldDef | undefined => fields.find((f) => f.name === name);
  const next = (): void => {
    const problem = choiceProblem(named(controlling), named(dependent), fields);
    if (problem) setError(problem);
    else onContinue(controlling!, dependent!);
  };
  return (
    <SetupCard over={`${object.label} Field Dependency`} title="New Field Dependency" back={{ label: `${object.label} Field Dependencies`, to: listOf(object) }} error={error}
      actions={<><Button variant="brand" onClick={next}>Continue</Button><Button onClick={() => go(listOf(object))}>Cancel</Button></>}>
      <p>With a dependency, what is chosen in one field decides which values another field offers.</p>
      <ul className="ob-criteria"><li>The field that drives filtering is called the "controlling field." It is a checkbox, or a picklist with fewer than 300 values.</li><li>The field that has its values filtered is called the "dependent field." It is a picklist or multi-select picklist you made yourself.</li></ul>
      <div className="lb-form ob-narrow">
        <Combobox label="Controlling Field" required searchable options={fieldOptions(fields.filter(mayControl))} value={controlling} onChange={(v) => { setControlling(v); setError(null); }} />
        <Combobox label="Dependent Field" required searchable options={fieldOptions(fields.filter(mayDepend))} value={dependent} onChange={(v) => { setDependent(v); setError(null); }} />
      </div>
    </SetupCard>
  );
}

interface EditorProps extends PageProps {
  readonly controlling: FieldDef;
  readonly dependent: FieldDef;
  readonly design: OpenDesign;
  readonly isNew: boolean;
}
function Editor({ object, controlling, dependent, design, isNew }: EditorProps) {
  const go = useGo();
  const goSaved = useGoSaved();
  const toast = useToast();
  const start = useMemo<Matrix>(() => (isNew ? {} : matrixOf(design.body)), [isNew, design]);
  const { draft: matrix, set, dirty } = useDraftOf(start, String(design.version));
  const [preview, setPreview] = useState(false);
  const saving = useSaveField(object, design, () => { toast({ variant: 'success', title: `The dependency of "${dependent.label}" was saved.` }); goSaved(listOf(object)); });
  useUnsaved(dirty || isNew);
  const save = (): void => saving.save(design.label, withDependency(design.body, controlling.name, matrix), `Its values depend on ${controlling.label}`);
  const isEmpty = Object.values(matrix).every((by) => by.length === 0);
  const buttons = (
    <>
      <Button variant="brand" disabled={saving.busy || design.locked || (!dirty && !isNew)} onClick={save}>Save</Button>
      <Button disabled={saving.busy} onClick={() => go(listOf(object))}>Cancel</Button>
      <Button onClick={() => setPreview(true)}>Preview</Button>
    </>
  );
  return (
    <SetupCard over={`${object.label} Field Dependency`} title={isNew ? 'New Field Dependency' : 'Edit Field Dependency'} back={{ label: `${object.label} Field Dependencies`, to: listOf(object) }} actions={buttons} design={design} error={saving.pending ? null : saving.error}>
      <dl className="ob-facts"><div><dt>Controlling Field</dt><dd>{controlling.label}</dd></div><div><dt>Dependent Field</dt><dd>{dependent.label}</dd></div></dl>
      {isEmpty ? <InlineAlert variant="info">No values are included yet. Saved like this, "{dependent.label}" would offer nothing at all.</InlineAlert> : null}
      <MatrixEditor controlling={controlling} dependent={dependent} matrix={matrix} disabled={design.locked} onChange={set} />
      <footer className="ob-foot ob-buttons">{buttons}</footer>
      {preview ? <PreviewWindow controlling={controlling} dependent={dependent} matrix={matrix} onClose={() => setPreview(false)} /> : null}
      <LossWindow saving={saving} />
    </SetupCard>
  );
}
