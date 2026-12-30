import { useState } from 'react';
import { Button, ButtonIcon, Card, CheckboxToggle, Combobox, DualListbox, Modal, ProgressIndicator, Spinner, useToast } from '../../../ui';
import type { OpenDesign } from '../../api/client';
import { apiNameProblem, partName } from '../../designs/names';
import { DeleteWindow, NameFields, useRequest, VersionsWindow } from '../../designs/windows';
import type { DescribeView, ObjectDef, PathBody } from '../../engine';
import { useApi, useDescribe, useDesigns } from '../../frame/context';
import { useAskToClose, useAskToLeave, useDiffers, useUnsaved } from '../../frame/leave';
import { RichTextInput } from '../../pages/editor/RichTextInput';
import { fieldOptions, SaveError, SetupCard, Tick, useOpenDesign, useSaveDesign } from '../shared';
import { guidanceLength, MAX_GUIDANCE, MAX_KEY_FIELDS, pathBody, pathDraft, stepsFor, type PathDraft, type PathStep } from './steps';

interface PageProps { readonly object: ObjectDef }

/** "Path Settings" of one object: its path, on or off, and the wizard to change it. */
export function PathPage({ object }: PageProps) {
  const api = useApi();
  const toast = useToast();
  const list = useDesigns<PathBody>('path', object.name);
  const found = list.data?.[0];
  const opened = useOpenDesign<PathBody>(found ? { kind: 'path', name: found.name } : null);
  const describe = useDescribe(object.name);
  const [open, setOpen] = useState<'wizard' | 'delete' | 'versions' | null>(null);
  const { busy, error, run } = useRequest();
  const reload = (): void => { setOpen(null); list.reload(); opened.reload(); };
  if (!list.data || !describe || (found && !opened.data)) return <Card>{list.error ?? opened.error ? <SaveError error={list.error ?? opened.error} /> : <div className="lb-wait"><Spinner /></div>}</Card>;
  const design = found ? opened.data : null;
  if (open === 'wizard') return <PathWizard object={object} describe={describe} design={design} onCancel={() => setOpen(null)} onSaved={reload} />;
  const turn = (): void => void run(async () => {
    if (!design) return;
    await api.save({ kind: 'path', name: design.name, label: design.label, body: { ...design.body, active: !design.body.active } as never, baseVersion: design.version, summary: design.body.active ? 'Deactivated' : 'Activated' });
    toast({ variant: 'success', title: `The path "${design.label}" is ${design.body.active ? 'off' : 'on'}.` });
    reload();
  });
  const picklists = describe.fields.filter((f) => f.type === 'picklist');
  return (
    <SetupCard over={object.label} title="Path Settings" design={design} error={error} actions={design ? null : <Button disabled={picklists.length === 0} onClick={() => setOpen('wizard')}>New Path</Button>}>
      <p>A path shows the steps of a record at the top of its page, so that everybody sees where it stands and what comes next.</p>
      <p>For a path you choose:</p>
      <ul className="slds-list_dotted"><li>The picklist whose values are the steps</li><li>The fields that show at each step</li><li>The advice, reminders and links that show at each step</li></ul>
      {design ? (
        <table className="lb-table">
          <thead><tr><th scope="col">Path Name</th><th scope="col">Active</th><th scope="col">Object</th><th scope="col">Picklist</th><th scope="col">Action</th></tr></thead>
          <tbody><tr>
            <th scope="row">{design.label}</th><td><Tick on={design.body.active} label="Active" /></td><td>{object.label}</td><td>{describe.fields.find((f) => f.name === design.body.picklistField)?.label ?? design.body.picklistField}</td>
            <td className="ob-row-actions">
              <Button variant="base" disabled={design.locked} onClick={() => setOpen('delete')}>Delete</Button><Button variant="base" disabled={design.locked} onClick={() => setOpen('wizard')}>Edit</Button>
              <Button variant="base" disabled={busy || design.locked} onClick={turn}>{design.body.active ? 'Deactivate' : 'Activate'}</Button><Button variant="base" onClick={() => setOpen('versions')}>Versions</Button>
            </td>
          </tr></tbody>
        </table>
      ) : <p className="lb-weak">{picklists.length ? `${object.labelPlural} have no path yet.` : `${object.labelPlural} have no picklist, and a path needs one.`}</p>}
      {open === 'delete' && design ? <DeleteWindow design={design} onClose={() => setOpen(null)} onDone={reload} /> : null}
      {open === 'versions' && design ? <VersionsWindow design={design} onClose={() => setOpen(null)} onRestored={reload} /> : null}
    </SetupCard>
  );
}

const STEPS = [{ id: 'name', label: 'Name and Object' }, { id: 'steps', label: 'Fields and Text' }, { id: 'finish', label: 'Finish' }];

interface WizardProps extends PageProps {
  readonly describe: DescribeView;
  readonly design: OpenDesign<PathBody> | null;
  readonly onCancel: () => void;
  readonly onSaved: () => void;
}
/** The three steps of the path editor. Nothing is saved before Finish. */
function PathWizard({ object, describe, design, onCancel, onSaved }: WizardProps) {
  const toast = useToast();
  const ask = useAskToLeave();
  const picklists = describe.fields.filter((f) => f.type === 'picklist');
  const [start] = useState(() => {
    const d = pathDraft(design?.label ?? '', design ? partName(design.name) : '', design?.body ?? null);
    const picklistField = d.picklistField || (picklists.length === 1 ? picklists[0]!.name : '');
    return { ...d, picklistField, steps: stepsFor(picklists.find((f) => f.name === picklistField), d.steps) };
  });
  const [draft, setDraft] = useState<PathDraft>(start);
  const [step, setStep] = useState('name');
  const [tried, setTried] = useState(false);
  const { busy, error, save } = useSaveDesign();
  const dirty = JSON.stringify(draft) !== JSON.stringify(start);
  useUnsaved(dirty);
  const change = (more: Partial<PathDraft>): void => setDraft((d) => ({ ...d, ...more }));
  const nameGood = draft.label.trim() !== '' && (design !== null || !apiNameProblem(draft.name)) && draft.picklistField !== '';
  const tooLong = draft.steps.find((s) => guidanceLength(s.info) > MAX_GUIDANCE);
  const next = (): void => {
    setTried(true);
    if (step === 'name' ? !nameGood : tooLong) return;
    setTried(false);
    setStep(step === 'name' ? 'steps' : 'finish');
  };
  const finish = (): void => save({ kind: 'path', name: design?.name ?? `${object.name}.${draft.name}`, label: draft.label.trim(), body: pathBody(draft, object.name, design?.body ?? null), baseVersion: design?.version ?? null }, () => {
    toast({ variant: 'success', title: `The path "${draft.label.trim()}" was saved.` });
    onSaved();
  });
  const buttons = (
    <>
      <Button disabled={busy} onClick={() => ask(onCancel)}>Cancel</Button>
      {step === 'name' ? null : <Button disabled={busy} onClick={() => setStep(step === 'finish' ? 'steps' : 'name')}>Back</Button>}
      {step === 'finish' ? <Button variant="brand" disabled={busy} onClick={finish}>Finish</Button> : <Button variant="brand" onClick={next}>Next</Button>}
    </>
  );
  return (
    <SetupCard over={`${object.label} Path`} title={design?.label ?? 'New Path'} error={error}>
      <ProgressIndicator showLabels steps={STEPS} current={step} onStep={(id) => { if (STEPS.findIndex((s) => s.id === id) < STEPS.findIndex((s) => s.id === step)) setStep(id); }} />
      {step === 'name' ? (
        <>
          <h3 className="ob-title">Name Your Path and Choose an Object</h3>
          <p>A path shows the values of one picklist as steps at the top of each record.</p>
          <div className="lb-form ob-narrow">
            <NameFields labelLabel="Path Name" nameLabel="API Reference Name" label={draft.label} name={draft.name} nameLocked={design ? 'The name stays as it is.' : null} showProblems={tried} onChange={change} />
            <Combobox label="Object" required disabled options={[{ value: object.name, label: object.label }]} value={object.name} onChange={() => undefined} />
            <Combobox label="Picklist" required disabled={design !== null} options={fieldOptions(picklists)} value={draft.picklistField || null} error={tried && !draft.picklistField ? 'Complete this field.' : null}
              onChange={(name) => change({ picklistField: name ?? '', steps: stepsFor(picklists.find((f) => f.name === name), draft.steps) })} />
          </div>
        </>
      ) : null}
      {step === 'steps' ? <StepsStep draft={draft} describe={describe} onChange={(steps) => change({ steps })} /> : null}
      {step === 'finish' ? (
        <>
          <h3 className="ob-title">Activate Your Path and Enable Celebrations</h3>
          <div className="lb-form">
            <CheckboxToggle label="Activate Your Path" checked={draft.active} onChange={(active) => change({ active })} />
            <p className="lb-weak">An active path shows on the records and on the board of this picklist. You can also save it now and activate it later.</p>
            <CheckboxToggle label="Enable Celebrations" onText="Enabled" offText="Disabled" checked={draft.celebrations} onChange={(celebrations) => change({ celebrations })} />
            <p className="lb-weak">Confetti falls when a record reaches a step you choose here, on its page and on the board.</p>
            {draft.celebrations ? (
              <>
                <DualListbox label="Picklist Values" rows={5} reorder={false} availableLabel="Available" selectedLabel="Selected for Celebration" options={draft.steps.map((s) => ({ value: s.picklistValueName, label: s.label ?? s.picklistValueName }))}
                  value={draft.steps.filter((s) => s.celebrate).map((s) => s.picklistValueName)} onChange={(chosen) => change({ steps: draft.steps.map((s) => ({ ...s, celebrate: chosen.includes(s.picklistValueName) })) })} />
                <Combobox className="ob-narrow" label="Celebration Frequency" options={['Rarely', 'Sometimes', 'Often', 'Always'].map((v) => ({ value: v, label: v }))} value={draft.frequency} onChange={(v) => v && change({ frequency: v as PathDraft['frequency'] })} />
              </>
            ) : null}
          </div>
        </>
      ) : null}
      <footer className="ob-foot ob-buttons">{buttons}</footer>
    </SetupCard>
  );
}

interface StepsStepProps {
  readonly draft: PathDraft;
  readonly describe: DescribeView;
  readonly onChange: (steps: readonly PathStep[]) => void;
}
function StepsStep({ draft, describe, onChange }: StepsStepProps) {
  const [at, setAt] = useState(0);
  const [choosing, setChoosing] = useState(false);
  const step = draft.steps[at];
  const labelOf = (name: string): string => describe.fields.find((f) => f.name === name)?.label ?? name;
  if (!step) return <p>This picklist has no values.</p>;
  const put = (more: Partial<PathStep>): void => onChange(draft.steps.map((s, i) => (i === at ? { ...s, ...more } : s)));
  const left = MAX_GUIDANCE - guidanceLength(step.info);
  const words = step.label ?? step.picklistValueName;
  return (
    <>
      <h3 className="ob-title">Select Fields and Provide Guidance for Each Step in the Path</h3>
      <p>For each step in the process:</p>
      <ul className="slds-list_dotted"><li>Choose the fields that matter at this step.</li><li>Write a few words that help, such as a tip, a link or what to ask.</li></ul>
      <div className="ob-chevrons">
        <ButtonIcon icon="utility:chevronleft" variant="border-filled" label="Previous step of the path" disabled={at === 0} onClick={() => setAt(at - 1)} />
        <div className="ob-chevron-row" role="tablist" aria-label="Steps">
          {draft.steps.map((s, i) => <button key={s.picklistValueName} type="button" role="tab" aria-selected={i === at} onClick={() => setAt(i)}>{s.label ?? s.picklistValueName}</button>)}
        </div>
        <ButtonIcon icon="utility:chevronright" variant="border-filled" label="Next step of the path" disabled={at === draft.steps.length - 1} onClick={() => setAt(at + 1)} />
      </div>
      <div className="ob-two" role="tabpanel" aria-label={words}>
        <section>
          <div className="ob-card-head"><h4 className="lb-group">Fields</h4><Button onClick={() => setChoosing(true)}>{step.fieldNames?.length ? 'Update Fields' : 'Add Fields'}</Button></div>
          {step.fieldNames?.length ? <ol className="ob-plain">{step.fieldNames.map((f) => <li key={f}>{labelOf(f)}</li>)}</ol> : <p className="lb-weak">No key fields. You can add up to {MAX_KEY_FIELDS}.</p>}
        </section>
        <section>
          <RichTextInput key={step.picklistValueName} label="Guidance for Success" pictures={false} value={step.info ?? ''} error={left < 0 ? `The guidance is ${-left} characters too long.` : null} onChange={(info) => put({ info })} />
          <p className="lb-weak" role="status">Number of characters remaining: {Math.max(0, left)}</p>
        </section>
      </div>
      {choosing ? <FieldsWindow describe={describe} start={step.fieldNames ?? []} onClose={() => setChoosing(false)} onSave={(fieldNames) => { put({ fieldNames }); setChoosing(false); }} /> : null}
    </>
  );
}

function FieldsWindow({ describe, start, onClose, onSave }: { readonly describe: DescribeView; readonly start: readonly string[]; readonly onClose: () => void; readonly onSave: (fields: readonly string[]) => void }) {
  const [fields, setFields] = useState(start);
  const { close } = useAskToClose(useDiffers(fields), onClose);
  return (
    <Modal title="Select fields for this stage" size="medium" onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" onClick={() => onSave(fields)}>Done</Button></>}>
      <DualListbox label="Key fields" hideLabel rows={8} max={MAX_KEY_FIELDS} availableLabel="Available Fields" selectedLabel={`Selected Fields (${fields.length} of ${MAX_KEY_FIELDS})`} hint="Move the fields you want to include to the right." options={fieldOptions(describe.fields.filter((f) => f.type !== 'encryptedstring'))} value={fields} onChange={setFields} />
    </Modal>
  );
}
