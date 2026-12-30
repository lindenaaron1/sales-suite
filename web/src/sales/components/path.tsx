import { useState } from 'react';
import { flagOf, textOf, type PathBody } from '../../../../packages/platform/src/page-engine/index.js';
import { InlineAlert, Path, RichText, useToast, type PathStage } from '../../ui';
import { messageOf } from '../api/client';
import { fieldNamed, useCrm, useObject, useTellChanges } from '../api/context';
import { PageField } from '../fields/PageField';
import { usePage } from '../page/context';
import type { FieldDef } from '../../../../packages/platform/src/contracts.js';
import type { ComponentProps, DrawnComponent } from '../page/types';
import { celebrates, throwConfetti } from '../ui/confetti';

function outcomeOf(field: FieldDef, value: string): PathStage['outcome'] {
  const stage = field.picklist?.find((p) => p.value === value);
  // Only a stage says that something was lost. A closed task is done.
  return stage?.won || stage?.converted ? 'won' : stage?.closed && field.name === 'StageName' ? 'lost' : undefined;
}

function PathComponent({ component }: ComponentProps) {
  const crm = useCrm();
  const tell = useTellChanges();
  const toast = useToast();
  const { describe, record, resolved, edit, mode, object } = usePage();
  const [busy, setBusy] = useState(false);
  const design = resolved.path?.body as unknown as PathBody | undefined;
  const label = useObject(object)?.label ?? '';
  if (!describe || !record) return null;
  const field = design && fieldNamed(describe, design.picklistField);
  if (!design || !field) return mode === 'edit' ? <InlineAlert>This object has no active path yet.</InlineAlert> : null;
  const steps = design.pathAssistantSteps;
  const current = String(record.values[field.name] ?? '');
  const linear = textOf(component, 'variant') !== 'non-linear';
  const advance = async (stage: string): Promise<void> => {
    setBusy(true);
    try {
      await crm.update(record.object, record.id, { values: { [field.name]: stage } });
      if (celebrates(design, stage)) throwConfetti();
      toast({ variant: 'success', title: `${field.label} changed successfully.` });
      tell([{ object: record.object, id: record.id }]);
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    } finally {
      setBusy(false);
    }
  };
  const details = (stage: string) => {
    const step = steps.find((s) => s.picklistValueName === stage);
    return (
      <div className="dl-path-details">
        <div><h3 className="slds-text-title_bold">Key Fields</h3>{step?.fieldNames?.length ? step.fieldNames.map((f) => <PageField key={f} describe={describe} record={record} path={f} edit={edit} />) : <p className="dl-none">This stage has no key fields.</p>}</div>
        <div><h3 className="slds-text-title_bold">Guidance for Success</h3>{step?.info ? <RichText html={step.info} /> : <p className="dl-none">This stage has no guidance.</p>}</div>
      </div>
    );
  };
  const hasDetails = steps.some((s) => s.fieldNames?.length || s.info);
  const mayAdvance = !flagOf(component, 'hideUpdateButton') && record.access.edit && field.updateable;
  return (
    <div className={linear ? 'dl-path' : 'dl-path dl-path_free'} role="group" aria-label={`${label} path`}>
      <Path stages={steps.map((s) => ({ id: s.picklistValueName, label: s.label ?? s.picklistValueName, outcome: outcomeOf(field, s.picklistValueName) }))} current={current} fieldLabel={field.label} busy={busy}
        onAdvance={mayAdvance ? (stage) => void advance(stage) : undefined} details={hasDetails ? details : undefined} />
    </div>
  );
}

export const PATH: DrawnComponent = { name: 'runtime_sales_pathassistant:pathAssistant', draw: PathComponent };
