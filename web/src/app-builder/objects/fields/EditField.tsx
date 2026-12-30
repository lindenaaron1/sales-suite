import { useMemo, useState } from 'react';
import { Button, useToast } from '../../../ui';
import type { OpenDesign } from '../../api/client';
import type { FieldDef, ObjectDef } from '../../engine';
import { useAskToLeave, useUnsaved } from '../../frame/leave';
import { SetupCard, useDraftOf } from '../shared';
import { DetailInputs } from './DetailInputs';
import { bodyOf, detailProblems, draftOf, standardBodyOf, summaryProblems, type FieldDraft, type Problems } from './draft';
import { LossWindow, useSaveField } from './FieldWindows';
import { kindLabel } from './types';
import { FormulaStep, SummaryStep } from './WizardSteps';

export interface EditFieldProps {
  readonly object: ObjectDef;
  readonly field: FieldDef;
  readonly design: OpenDesign;
  readonly onCancel: () => void;
  readonly onSaved: () => void;
}

export function editProblems(d: FieldDraft, standard: boolean): Problems {
  return {
    ...detailProblems(d, { nameLocked: true, standard }), ...(!standard && d.kind === 'Summary' && summaryProblems(d)), ...(!standard && d.kind === 'Formula' && !d.formula.trim() && { formula: 'Enter a formula.' }),
  };
}

/** The Edit page of a field: everything at once, with the name and the type as they are. */
export function EditField({ object, field, design, onCancel, onSaved }: EditFieldProps) {
  const toast = useToast();
  const ask = useAskToLeave();
  const start = useMemo(() => draftOf(field.name, design.label, design.body), [field.name, design]);
  const { draft, set, dirty } = useDraftOf(start, String(design.version));
  const [tried, setTried] = useState(false);
  const saving = useSaveField(object, design, () => { toast({ variant: 'success', title: `The field "${draft.label.trim()}" was saved.` }); onSaved(); });
  useUnsaved(dirty);
  const standard = !field.custom;
  const problems = tried ? editProblems(draft, standard) : {};
  const change = (more: Partial<FieldDraft>): void => set((d) => ({ ...d, ...more }));
  const save = (): void => {
    setTried(true);
    if (Object.keys(editProblems(draft, standard)).length) return;
    saving.save(draft.label.trim(), standard ? standardBodyOf(draft, design.body) : bodyOf(draft, design.body), '');
  };
  const buttons = <><Button variant="brand" disabled={saving.busy || !dirty} onClick={save}>Save</Button><Button disabled={saving.busy} onClick={() => ask(onCancel)}>Cancel</Button></>;
  const props = { draft, change, problems, object };
  return (
    <SetupCard over={`${object.label} ${standard ? 'Standard' : 'Custom'} Field`} title={`Edit ${field.label}`} actions={buttons} error={saving.pending ? null : saving.error}>
      <p className="ob-step-about">Data Type <strong>{kindLabel(draft.kind)}</strong> · API Name <strong>{field.name}</strong></p>
      <DetailInputs {...props} mode="edit" standard={standard} saved={new Set(start.values.map((v) => v.value))} locks={design.lockedParts} />
      {!standard && draft.kind === 'Formula' ? <FormulaStep {...props} own={field.name} /> : null}
      {!standard && draft.kind === 'Summary' ? <SummaryStep {...props} /> : null}
      <footer className="ob-foot ob-buttons">{buttons}</footer>
      <LossWindow saving={saving} />
    </SetupCard>
  );
}
