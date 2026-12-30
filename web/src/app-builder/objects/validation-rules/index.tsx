import { useState } from 'react';
import { Button, Checkbox, Combobox, RadioGroup, Textarea, useToast } from '../../../ui';
import type { OpenDesign } from '../../api/client';
import { DesignTable } from '../../designs/DesignTable';
import { apiNameProblem, partName } from '../../designs/names';
import { DeleteWindow, NameFields, VersionsWindow } from '../../designs/windows';
import type { JsonObject, ObjectDef } from '../../engine';
import { useDescribe } from '../../frame/context';
import { useGo, useUnsaved } from '../../frame/leave';
import { pathTo } from '../../frame/routes';
import { FormulaEditor } from '../formula/FormulaEditor';
import { fieldOptions, Opened, SetupCard, Tick, useDraftOf, useGoSaved, useOpenDesign, useSaveDesign } from '../shared';

/** The body of a validation rule. */
export interface ValidationRuleBody {
  readonly active: boolean;
  readonly description?: string;
  readonly errorConditionFormula: string;
  readonly errorMessage: string;
  /** Left out: the message shows at the top of the page. */
  readonly errorDisplayField?: string;
}
interface PageProps { readonly object: ObjectDef }

export function ValidationRulesPage({ object }: PageProps) {
  const go = useGo();
  const describe = useDescribe(object.name);
  const place = (field: string | undefined): string => (field ? describe?.fields.find((f) => f.name === field)?.label ?? field : 'Top of Page');
  return (
    <DesignTable<ValidationRuleBody> kind="validationRule" object={object.name} over={null} title="Validation Rules" onNew={() => go(pathTo('objects', object.name, 'validation-rules', 'new'))}
      columns={[
        { id: 'place', label: 'Error Location', sortable: true, noMenu: true, width: 140, text: (d) => place(d.body.errorDisplayField), render: (d) => place(d.body.errorDisplayField) },
        { id: 'message', label: 'Error Message', noMenu: true, width: 260, text: (d) => d.body.errorMessage, render: (d) => d.body.errorMessage },
        { id: 'active', label: 'Active', sortable: true, noMenu: true, width: 80, text: (d) => (d.body.active ? 'Yes' : 'No'), render: (d) => <Tick on={d.body.active} label="Active" /> },
      ]} />
  );
}

export function ValidationRulePage({ object, name }: PageProps & { readonly name: string }) {
  const loaded = useOpenDesign<ValidationRuleBody>(name === 'new' ? null : { kind: 'validationRule', name: `${object.name}.${name}` });
  if (name === 'new') return <Editor object={object} design={null} onSaved={() => undefined} />;
  return <Opened of={loaded}>{(design) => <Editor object={object} design={design} onSaved={loaded.reload} />}</Opened>;
}

const TOP = '';

interface EditorProps extends PageProps {
  readonly design: OpenDesign<ValidationRuleBody> | null;
  readonly onSaved: () => void;
}
function Editor({ object, design, onSaved }: EditorProps) {
  const go = useGo();
  const goSaved = useGoSaved();
  const toast = useToast();
  const describe = useDescribe(object.name);
  const { busy, error, save } = useSaveDesign();
  const b = design?.body;
  const { draft, set, dirty } = useDraftOf({
    label: design?.label ?? '', name: design ? partName(design.name) : '', active: b?.active ?? true, description: b?.description ?? '', formula: b?.errorConditionFormula ?? '', message: b?.errorMessage ?? '', field: b?.errorDisplayField ?? TOP,
    onField: Boolean(b?.errorDisplayField),
  }, `${design?.version ?? 0}`);
  const [tried, setTried] = useState(false);
  const [open, setOpen] = useState<'delete' | 'versions' | null>(null);
  useUnsaved(dirty);
  const change = (more: Partial<typeof draft>): void => set((d) => ({ ...d, ...more }));
  const locked = design?.locked === true;
  const list = pathTo('objects', object.name, 'validation-rules');
  const need = (value: string): string | null => (tried && !value.trim() ? 'Complete this field.' : null);
  const submit = (): void => {
    setTried(true);
    if (!draft.label.trim() || (!design && apiNameProblem(draft.name)) || !draft.formula.trim() || !draft.message.trim() || (draft.onField && !draft.field)) return;
    const { errorDisplayField: _f, description: _d, ...kept } = (b ?? {}) as JsonObject;
    const body: JsonObject = {
      ...kept, active: draft.active, errorConditionFormula: draft.formula, errorMessage: draft.message.trim(), ...(draft.description.trim() && { description: draft.description.trim() }), ...(draft.onField && { errorDisplayField: draft.field }),
    };
    save({ kind: 'validationRule', name: design?.name ?? `${object.name}.${draft.name}`, label: draft.label.trim(), body, baseVersion: design?.version ?? null }, (saved) => {
      toast({ variant: 'success', title: `The validation rule "${saved.label}" was saved.` });
      if (design) onSaved();
      else goSaved(pathTo('objects', object.name, 'validation-rules', partName(saved.name)));
    });
  };
  const buttons = locked ? <Button onClick={() => setOpen('versions')}>Versions</Button> : (
    <>
      <Button variant="brand" disabled={busy || !dirty} onClick={submit}>Save</Button>
      {design ? <><Button onClick={() => setOpen('versions')}>Versions</Button><Button onClick={() => setOpen('delete')}>Delete</Button></> : null}
      <Button disabled={busy} onClick={() => go(list)}>Cancel</Button>
    </>
  );
  return (
    <SetupCard over={`${object.label} Validation Rule`} title={design?.label ?? 'New Validation Rule'} back={{ label: `${object.label} Validation Rules`, to: list }} actions={buttons} design={design} error={error}>
      <p>A validation rule stops a record from being saved with wrong values. Write a formula that is true when something is wrong, and the message to show then. The person can correct the record and save it again.</p>
      <div className="lb-form">
        {locked ? null : <div className="ob-narrow"><NameFields labelLabel="Rule Label" nameLabel="Rule Name" label={draft.label} name={draft.name} nameLocked={design ? 'The name stays as it is. Use Rename in the list to change it.' : null} showProblems={tried} onChange={change} /></div>}
        <Checkbox label="Active" disabled={locked} checked={draft.active} onChange={(active) => change({ active })} />
        <Textarea label="Description" readOnly={locked} maxLength={255} value={draft.description} onChange={(description) => change({ description })} />
        <h3 className="ob-bar">Error Condition Formula</h3>
        <p className="lb-weak">Example: Discount__c &gt; 30 shows the error message when the discount is more than 30.</p>
        <FormulaEditor label="Error Condition Formula" required kind="validationRule" object={object.name} resultType="boolean" disabled={locked} value={draft.formula} error={need(draft.formula)} onChange={(formula) => change({ formula })} />
        <h3 className="ob-bar">Error Message</h3>
        <Textarea label="Error Message" required readOnly={locked} maxLength={255} hint="Shows when the formula above is true." value={draft.message} error={need(draft.message)} onChange={(message) => change({ message })} />
        <RadioGroup label="Error Location" disabled={locked} hint="The message shows at the top of the page or below one field." value={draft.onField ? 'field' : 'top'} onChange={(v) => change({ onField: v === 'field' })} options={[{ value: 'top', label: 'Top of Page' }, { value: 'field', label: 'Field' }]} />
        {draft.onField ? <Combobox label="Field" required searchable className="ob-narrow" disabled={locked} options={fieldOptions(describe?.fields ?? [])} value={draft.field || null} error={need(draft.field)} onChange={(field) => change({ field: field ?? TOP })} /> : null}
      </div>
      <footer className="ob-foot ob-buttons">{buttons}</footer>
      {open === 'delete' && design ? <DeleteWindow design={design} onClose={() => setOpen(null)} onDone={() => goSaved(list)} /> : null}
      {open === 'versions' && design ? <VersionsWindow design={design} onClose={() => setOpen(null)} onRestored={() => { setOpen(null); onSaved(); }} /> : null}
    </SetupCard>
  );
}
