import { useEffect } from 'react';
import { Checkbox, Combobox, Input, RadioGroup } from '../../../ui';
import { partName } from '../../designs/names';
import type { ObjectDef } from '../../engine';
import { useDescribe, useDesigns } from '../../frame/context';
import { ObjectChoice } from '../../pages/editor/choices';
import { FilterList } from '../filters/FilterInputs';
import type { FilterRow } from '../filters/rows';
import { FormulaEditor } from '../formula/FormulaEditor';
import { fieldOptions } from '../shared';
import type { FieldDraft, Problems } from './draft';
import { withCents } from './draft';
import { checkTypeOf, FIELD_KINDS, FORMULA_RESULTS, isNumeric, type FieldKind } from './types';

interface StepProps {
  readonly draft: FieldDraft;
  readonly change: (more: Partial<FieldDraft>) => void;
  readonly problems: Problems;
  readonly object: ObjectDef;
}

interface TypeListProps {
  readonly value: FieldKind | null;
  readonly onChange: (kind: FieldKind) => void;
  readonly only?: readonly FieldKind[];
  readonly error?: string | null;
}
/** Step 1: every type with its description beside it. */
export function TypeList({ value, onChange, only, error }: TypeListProps) {
  const kinds = FIELD_KINDS.filter((k) => !only || only.includes(k.kind));
  return (
    <div className="ob-types" role="radiogroup" aria-label="Data Type">
      {error ? <p className="ob-bad" role="alert">{error}</p> : null}
      {kinds.map(({ kind, label, about }) => (
        <label key={kind} className="ob-type"><input type="radio" name="field-type" aria-label={label} aria-describedby={`about-${kind}`} value={kind} checked={value === kind} onChange={() => onChange(kind)} /><span className="ob-type-label">{label}</span><span className="ob-type-about" id={`about-${kind}`}>{about}</span></label>
      ))}
    </div>
  );
}

/** "Choose output type" of a formula. */
export function ResultStep({ draft: d, change, problems }: StepProps) {
  return (
    <div className="lb-form">
      <h3 className="ob-bar">Formula Return Type</h3>
      <div className="ob-types" role="radiogroup" aria-label="Formula Return Type">
        {FORMULA_RESULTS.map(({ kind, about, example }) => (
          <label key={kind} className="ob-type">
            <input type="radio" name="result-type" aria-label={FIELD_KINDS.find((k) => k.kind === kind)!.label} aria-describedby={`result-${kind}`} value={kind} checked={d.resultKind === kind} onChange={() => change({ resultKind: kind, ...(d.scale === '0' && withCents(kind) && { scale: '2' }) })} /><span className="ob-type-label">{FIELD_KINDS.find((k) => k.kind === kind)!.label}</span>
            <span className="ob-type-about" id={`result-${kind}`}>{about}<br /><span className="ob-code">Example: {example}</span></span>
          </label>
        ))}
      </div>
      {isNumeric(d.resultKind) ? <Input className="ob-short" label="Decimal Places" required value={d.scale} error={problems.scale ?? null} onChange={(scale) => change({ scale })} /> : null}
    </div>
  );
}

/** The formula itself, for the wizard and the Edit page. */
export function FormulaStep({ draft: d, change, problems, object, own }: StepProps & { readonly own?: string }) {
  return (
    <div className="lb-form">
      <FormulaEditor label={`${d.label || 'Formula'} (${FIELD_KINDS.find((k) => k.kind === d.resultKind)!.label}) =`} required object={object.name} resultType={checkTypeOf(d.resultKind)} blankAsZero={d.blankAsZero} own={own} error={problems.formula ?? null}
        value={d.formula} onChange={(formula) => change({ formula })} />
      <RadioGroup label="Blank Field Handling" value={d.blankAsZero ? 'zero' : 'blank'} onChange={(v) => change({ blankAsZero: v === 'zero' })} options={[{ value: 'zero', label: 'Treat blank fields as zeroes' }, { value: 'blank', label: 'Treat blank fields as blanks' }]} />
    </div>
  );
}

export function RelatedStep({ draft: d, change, problems }: StepProps) {
  return (
    <div className="lb-form ob-narrow">
      <p>Select the other object to which this object is related.</p>
      <ObjectChoice label="Related To" required value={d.relatedTo} error={problems.relatedTo ?? null} onChange={(relatedTo) => change({ relatedTo, ...(relatedTo !== d.relatedTo && { lookupFilter: null }) })} />
    </div>
  );
}

/** "Define the summary calculation". */
export function SummaryStep({ draft: d, change, problems, object }: StepProps) {
  const describe = useDescribe(object.name);
  const child = useDescribe(d.summaryOf?.split('.')[0]);
  const children = (describe?.childRelationships ?? []).map((c) => ({ value: `${c.object}.${c.field}`, label: `${c.object}.${c.field}` }));
  const labels = useChildLabels(children.map((c) => c.value));
  const types = d.summaryOperation === 'sum' ? ['currency', 'double', 'int', 'percent'] : ['currency', 'double', 'int', 'percent', 'date', 'datetime'];
  const fields = (child?.fields ?? []).filter((f) => types.includes(f.resultType ?? f.type));
  const strip = (name: string): string => partName(name);
  const rows = d.summaryFilters.map((f): FilterRow => ({ field: strip(f.field), operation: f.operation as FilterRow['operation'], value: f.value }));
  return (
    <div className="lb-form">
      <h3 className="ob-bar">Select Object to Summarize</h3>
      <Combobox label="Summarized Object" required searchable className="ob-narrow" options={children.map((c) => ({ ...c, label: labels(c.value) }))} value={d.summaryOf} error={problems.summaryOf ?? null}
        onChange={(summaryOf) => change({ summaryOf, summaryField: null, summaryFilters: [] })} />
      <h3 className="ob-bar">Select Roll-Up Type</h3>
      <RadioGroup label="Roll-Up Type" value={d.summaryOperation} onChange={(summaryOperation) => change({ summaryOperation, summaryField: null })} options={[{ value: 'count', label: 'COUNT' }, { value: 'sum', label: 'SUM' }, { value: 'min', label: 'MIN' }, { value: 'max', label: 'MAX' }]} />
      {d.summaryOperation === 'count' ? null : <Combobox label="Field to Aggregate" required searchable className="ob-narrow" options={fieldOptions(fields)} value={d.summaryField && strip(d.summaryField)} error={problems.summaryField ?? null} onChange={(f) => change({ summaryField: f && `${child!.name}.${f}` })} />}
      <h3 className="ob-bar">Filter Criteria</h3>
      <RadioGroup label="Filter Criteria" hideLabel value={rows.length ? 'some' : 'all'} onChange={(v) => change({ summaryFilters: v === 'all' ? [] : [{ field: '', operation: 'equals', value: '' }] })}
        options={[{ value: 'all', label: 'All records should be included in the calculation' }, { value: 'some', label: 'Only records meeting certain criteria should be included in the calculation' }]} />
      {rows.length && child ? <FilterList label="Filter Criteria" rows={rows} fields={child.fields} error={problems.summaryFilters ?? null} onChange={(next) => change({ summaryFilters: next.map((r) => ({ ...r, field: r.field && `${child.name}.${r.field}` })) })} /> : null}
    </div>
  );
}

/** `Task.WhoId` as "Tasks (Name)". */
function useChildLabels(paths: readonly string[]): (path: string) => string {
  const fields = useDesigns('field').data ?? [];
  const objects = useDesigns('object').data ?? [];
  const known = new Set(paths);
  const labels = new Map(fields.filter((f) => known.has(f.name)).map((f) => [f.name, f.label]));
  return (path) => {
    const [child] = path.split('.');
    const object = objects.find((o) => o.name === child);
    const plural = object?.body['pluralLabel'];
    return `${typeof plural === 'string' ? plural : object?.label ?? child!} (${labels.get(path) ?? partName(path)})`;
  };
}

interface LayoutsStepProps {
  /** Whose page layouts. */
  readonly object: string;
  readonly about: string;
  /** Over the ticks. */
  readonly head: string;
  readonly value: readonly string[] | null;
  readonly onChange: (names: readonly string[]) => void;
}
/** "Add to page layouts" and "Add custom related lists": every layout is ticked until somebody takes one out. */
export function LayoutsStep({ object, about, head, value, onChange }: LayoutsStepProps) {
  const layouts = useDesigns('layout', object).data;
  useEffect(() => { if (value === null && layouts) onChange(layouts.filter((l) => !l.locked).map((l) => l.name)); }, [value, layouts, onChange]);
  const chosen = value ?? [];
  return (
    <>
      <p>{about}</p>
      <table className="lb-table ob-access">
        <thead><tr><th scope="col"><Checkbox label={head} checked={chosen.length > 0 && chosen.length === layouts?.length} indeterminate={chosen.length > 0 && chosen.length < (layouts?.length ?? 0)} onChange={(on) => onChange(on ? (layouts ?? []).map((l) => l.name) : [])} /></th><th scope="col">Page Layout Name</th></tr></thead>
        <tbody>{layouts?.map((l) => <tr key={l.name}><td><Checkbox label={`Add to ${l.label}`} hideLabel disabled={l.locked} checked={chosen.includes(l.name)} onChange={(on) => onChange(on ? [...chosen, l.name] : chosen.filter((n) => n !== l.name))} /></td><th scope="row">{l.label}</th></tr>)}</tbody>
      </table>
    </>
  );
}
