import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button, InlineAlert, ProgressIndicator, Spinner, useToast } from '../../../ui';
import { apiNameFrom } from '../../designs/names';
import { useRequest } from '../../designs/windows';
import { messageOf } from '../../api/client';
import type { JsonObject, ObjectDef } from '../../engine';
import { useApi, useDescribe } from '../../frame/context';
import { useGo, useUnsaved } from '../../frame/leave';
import { pathTo } from '../../frame/routes';
import type { CheckAnswer } from '../formula/FormulaEditor';
import { SetupCard, useGoSaved } from '../shared';
import { DetailInputs } from './DetailInputs';
import { bodyOf, detailProblems, relatedProblems, startDraft, summaryProblems, type FieldDraft, type Problems } from './draft';
import { createField } from './requests';
import { checkTypeOf, hasDefault, kindLabel, type FieldKind } from './types';
import { FormulaStep, LayoutsStep, RelatedStep, ResultStep, SummaryStep, TypeList } from './WizardSteps';

export type StepId = 'type' | 'result' | 'formula' | 'related' | 'details' | 'summary' | 'layouts' | 'lists';
const TITLES: Readonly<Record<StepId, string>> = {
  type: 'Choose the field type', result: 'Choose output type', formula: 'Enter formula', related: 'Choose the related object', details: 'Enter the details', summary: 'Define the summary calculation',
  layouts: 'Add to page layouts', lists: 'Add custom related lists',
};

/** The steps, which differ by type. */
export function stepsOf(kind: FieldKind | null): readonly StepId[] {
  const own: readonly StepId[] = kind === 'Formula' ? ['result', 'formula'] : kind === 'Lookup' ? ['related', 'details'] : kind === 'Summary' ? ['details', 'summary'] : ['details'];
  return ['type', ...own, 'layouts', ...(kind === 'Lookup' ? ['lists'] as const : [])];
}

/** What keeps a step from going on. */
export function stepProblems(step: StepId, d: FieldDraft, taken: ReadonlySet<string>): Problems {
  if (step === 'details') return detailProblems(d, { taken });
  if (step === 'result') {
    const { label, name, scale } = detailProblems(d, { taken });
    return { ...(label && { label }), ...(name && { name }), ...(scale && { scale }) };
  }
  if (step === 'formula') return { ...(d.formula.trim() ? {} : { formula: 'Enter a formula.' }), ...(detailProblems(d, { taken }).helpText && { helpText: detailProblems(d, { taken }).helpText! }) };
  if (step === 'related') return relatedProblems(d);
  return step === 'summary' ? summaryProblems(d) : {};
}

/** The formula typed in a step: the server judges it before the next step. */
export function formulaIn(step: StepId, d: FieldDraft): { readonly field: keyof FieldDraft; readonly check: JsonObject } | null {
  if (step === 'formula') return { field: 'formula', check: { source: d.formula, kind: 'formulaField', resultType: checkTypeOf(d.resultKind), blankAsZero: d.blankAsZero } };
  if (step !== 'details' || !hasDefault(d.kind) || !d.defaultValue.trim()) return null;
  return { field: 'defaultValue', check: { source: d.defaultValue, kind: 'defaultValue', resultType: checkTypeOf(d.kind), blankAsZero: false } };
}

/** "New Custom Field", step by step. */
export function NewFieldPage({ object }: { readonly object: ObjectDef }) {
  const go = useGo();
  const goSaved = useGoSaved();
  const [dirty, setDirty] = useState(false);
  useUnsaved(dirty);
  const list = pathTo('objects', object.name, 'fields');
  return (
    <FieldWizard object={object} canRepeat onDirty={setDirty} onCancel={() => go(list)} onSaved={() => goSaved(list)}>{({ buttons, error, steps }) => (
      <SetupCard over={object.label} title="New Custom Field" back={{ label: `${object.label} Custom Fields`, to: list }} actions={buttons} error={error}>
        {steps}
        <footer className="ob-foot ob-buttons">{buttons}</footer>
      </SetupCard>
    )}</FieldWizard>
  );
}

export interface FieldWizardProps {
  readonly object: ObjectDef;
  /** Offers "Save & New". */
  readonly canRepeat?: boolean;
  readonly onSaved: (field: string) => void;
  readonly onCancel: () => void;
  readonly onDirty?: (dirty: boolean) => void;
  /** Draws what is around the steps: a page, or a window. */
  readonly children: (parts: { readonly buttons: ReactNode; readonly error: string | null; readonly steps: ReactNode }) => ReactNode;
}

export function FieldWizard({ object, canRepeat = false, onSaved, onCancel, onDirty, children }: FieldWizardProps) {
  const api = useApi();
  const toast = useToast();
  const describe = useDescribe(object.name);
  const [draft, setDraft] = useState<FieldDraft | null>(null);
  const parent = useDescribe(draft?.relatedTo ?? undefined);
  const [step, setStep] = useState<StepId>('type');
  const [tried, setTried] = useState(false);
  const [layouts, setLayouts] = useState<readonly string[] | null>(null);
  /** The ticks for the object the lookup points to; another object starts anew. */
  const [lists, setLists] = useState<{ readonly of: string; readonly names: readonly string[] } | null>(null);
  const { busy, error, clear, run } = useRequest();
  const [refused, setRefused] = useState<Problems>({});
  const [checking, setChecking] = useState(false);
  const isDirty = draft !== null;
  useEffect(() => { onDirty?.(isDirty); }, [isDirty, onDirty]);
  const taken = useMemo(() => new Set((describe?.fields ?? []).map((f) => f.name.toLowerCase())), [describe]);

  const steps = stepsOf(draft?.kind ?? null);
  const at = steps.indexOf(step);
  const problems = draft && tried ? { ...stepProblems(step, draft, taken), ...refused } : {};
  const change = (more: Partial<FieldDraft>): void => { setRefused({}); setDraft((d) => d && { ...d, ...more }); };
  const choose = (kind: FieldKind): void => setDraft((d) => (d?.kind === kind ? d : startDraft(kind, d ? { label: d.label, name: d.name, description: d.description, helpText: d.helpText } : {})));
  const move = (to: StepId): void => { setStep(to); setTried(false); setRefused({}); clear(); };
  const next = async (): Promise<void> => {
    setTried(true);
    if (!draft || Object.keys(stepProblems(step, draft, taken)).length) return;
    const formula = formulaIn(step, draft);
    if (formula) {
      setChecking(true);
      const answer = await api.call<CheckAnswer>('POST', '/builder/formula/check', { object: object.name, ...formula.check }).catch((e: unknown) => ({ ok: false, message: messageOf(e) }));
      setChecking(false);
      if (!answer.ok) return setRefused({ [formula.field]: answer.message });
    }
    // The names stay when somebody comes back to an earlier step.
    if (step === 'related' && !draft.relationshipName) change({ relationshipName: apiNameFrom(object.labelPlural).slice(0, 40) });
    move(steps[at + 1]!);
    return undefined;
  };
  const save = (another: boolean): void => {
    if (!draft) return;
    void run(async () => {
      const made = await createField(api, object.name, { name: `${draft.name}__c`, label: draft.label.trim(), body: bodyOf(draft), addToLayouts: layouts ?? [], addRelatedListTo: draft.kind === 'Lookup' && lists?.of === draft.relatedTo ? lists.names : [] });
      toast({ variant: 'success', title: `The field "${made.label}" was created.` });
      if (!another) { onSaved(made.name.slice(made.name.indexOf('.') + 1)); return; }
      setDraft(null);
      setLayouts(null);
      setLists(null);
      setStep('type');
      setTried(false);
    });
  };
  const props = draft && { draft, change, problems, object };
  const last = at === steps.length - 1;
  // Until the page layouts are read, nothing is ticked, and the field would be on none of them.
  const reading = (step === 'layouts' && layouts === null) || (step === 'lists' && lists?.of !== draft?.relatedTo);
  const buttons = (
    <>
      {at > 0 ? <Button disabled={busy} onClick={() => move(steps[at - 1]!)}>Previous</Button> : null}
      {last ? <>{canRepeat ? <Button disabled={busy || reading} onClick={() => save(true)}>Save & New</Button> : null}<Button variant="brand" disabled={busy || reading} onClick={() => save(false)}>Save</Button></> : <Button variant="brand" disabled={reading || checking} onClick={() => void next()}>Next</Button>}
      <Button disabled={busy} onClick={onCancel}>Cancel</Button>
    </>
  );
  return children({ buttons, error, steps: (
    <>
      <div className="ob-step">
        <h3 tabIndex={-1}>Step {at + 1}. {TITLES[step]}</h3><span>Step {at + 1} of {steps.length}</span>
      </div>
      <ProgressIndicator steps={steps.map((id) => ({ id, label: TITLES[id] }))} current={step} onStep={(id) => { if (steps.indexOf(id as StepId) < at) move(id as StepId); }} />
      {Object.keys(problems).length ? <InlineAlert variant="error">Error: Invalid Data. Review all error messages below to correct your data.</InlineAlert> : null}
      {draft && step !== 'type' ? <p className="ob-step-about">Field Label <strong>{draft.label || '—'}</strong> · Data Type <strong>{kindLabel(draft.kind)}</strong></p> : null}
      {step === 'type' ? (
        <>
          <p>Choose what kind of value the field holds.</p>
          <TypeList value={draft?.kind ?? null} onChange={choose} error={tried && !draft ? 'Select a field type.' : null} />
        </>
      ) : null}
      {props && step === 'result' ? <><DetailInputs {...props} mode="new" /><ResultStep {...props} /></> : null}
      {props && step === 'formula' ? <FormulaStep {...props} own={`${draft.name}__c`} /> : null}
      {props && step === 'related' ? <RelatedStep {...props} /> : null}
      {props && step === 'details' ? <DetailInputs {...props} mode="new" /> : null}
      {props && step === 'summary' ? <SummaryStep {...props} /> : null}
      {step === 'layouts' ? (
        <LayoutsStep object={object.name} head="Add Field" value={layouts} onChange={setLayouts}
          about="Choose the page layouts that get this field. It is put at the end of their first section. Without a layout the field shows on no page." />
      ) : null}
      {step === 'lists' && draft?.relatedTo ? (
        <LayoutsStep key={draft.relatedTo} object={draft.relatedTo} head="Add Related List" value={lists?.of === draft.relatedTo ? lists.names : null} onChange={(names) => setLists({ of: draft.relatedTo!, names })}
          about={`Select the page layouts of ${parent?.label ?? draft.relatedTo} that should list the ${object.labelPlural} pointing to each record. The list will be titled "${object.labelPlural}" and is added as the last related list. It will not appear on any page if you do not select a layout.`} />
      ) : null}
      {busy ? <Spinner size="small" label="Saving" /> : null}
    </>
  ) });
}
