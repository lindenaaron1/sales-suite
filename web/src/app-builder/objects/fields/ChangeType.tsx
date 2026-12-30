import { useMemo, useState } from 'react';
import { Button, InlineAlert, useToast } from '../../../ui';
import { useAskToLeave, useUnsaved } from '../../frame/leave';
import { SetupCard } from '../shared';
import { DetailInputs, keptWords } from './DetailInputs';
import { bodyOf, detailProblems, draftOf, startDraft, type FieldDraft } from './draft';
import type { EditFieldProps } from './EditField';
import { LossWindow, useSaveField } from './FieldWindows';
import { kindLabel, kindsToChangeTo, type FieldKind } from './types';
import { TypeList } from './WizardSteps';

/** "Change Field Type": the new type, its details, and a warning before values are lost. */
export function ChangeType({ object, field, design, onCancel, onSaved }: EditFieldProps) {
  const toast = useToast();
  const ask = useAskToLeave();
  const now = useMemo(() => draftOf(field.name, design.label, design.body), [field.name, design]);
  const [draft, setDraft] = useState<FieldDraft | null>(null);
  const [step, setStep] = useState<1 | 2>(1);
  const [tried, setTried] = useState(false);
  const saving = useSaveField(object, design, () => { toast({ variant: 'success', title: `"${field.label}" is now ${draft ? kindLabel(draft.kind) : ''}.` }); onSaved(); });
  useUnsaved(draft !== null);
  const choose = (kind: FieldKind): void => setDraft(keptWords(now, kind, startDraft(kind)));
  const problems = draft && tried && step === 2 ? detailProblems(draft, { nameLocked: true }) : {};
  const next = (): void => { setTried(!draft); if (draft) setStep(2); };
  const save = (): void => {
    setTried(true);
    if (!draft || Object.keys(detailProblems(draft, { nameLocked: true })).length) return;
    // What only the old type had must not stay behind in the body.
    const { valueSet: _v, displayFormat: _d, startingNumber: _s, maskType: _m, maskChar: _c, ...kept } = design.body;
    saving.save(draft.label.trim(), bodyOf(draft, draft.valuesFrom === 'own' && draft.values.length ? design.body : kept), `Changed the type from ${kindLabel(now.kind)} to ${kindLabel(draft.kind)}`);
  };
  const buttons = (
    <>
      {step === 2 ? <Button disabled={saving.busy} onClick={() => { setStep(1); setTried(false); }}>Previous</Button> : null}
      {step === 1 ? <Button variant="brand" onClick={next}>Next</Button> : <Button variant="brand" disabled={saving.busy} onClick={save}>Save</Button>}
      <Button disabled={saving.busy} onClick={() => ask(onCancel)}>Cancel</Button>
    </>
  );
  return (
    <SetupCard over={`${object.label} Custom Field`} title={`Change Field Type: ${field.label}`} actions={buttons} error={saving.pending ? null : saving.error}>
      <div className="ob-step"><h3>Step {step}. {step === 1 ? 'Choose the field type' : 'Enter the details'}</h3><span>Step {step} of 2</span></div>
      <InlineAlert variant="warning">Changing the type of a field can lose values that don't fit the new type. You are told before anything is saved.</InlineAlert>
      <p className="ob-step-about">Current Data Type <strong>{kindLabel(now.kind)}</strong></p>
      {step === 1 || !draft
        ? <TypeList only={kindsToChangeTo(now.kind)} value={draft?.kind ?? null} onChange={choose} error={tried && !draft ? 'Select a field type.' : null} />
        : <DetailInputs draft={draft} change={(more) => setDraft((d) => d && { ...d, ...more })} problems={problems} object={object} mode="edit" />}
      <LossWindow saving={saving} />
    </SetupCard>
  );
}
