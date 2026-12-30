import { Button, ButtonIcon, Checkbox, Combobox, InlineAlert, Input, RadioGroup, Textarea } from '../../../ui';
import { LOOKUP_FILTER_MESSAGE, type DescribeView, type FieldDef } from '../../engine';
import { useDescribe } from '../../frame/context';
import { FilterInputs } from '../filters/FilterInputs';
import { everyRow, operatorWords, valueWords } from '../filters/rows';
import { Facts, Tick, useObjectLabels } from '../shared';
import { comparedWith, comparedWords, newCriterion, newLookupFilter, startsElsewhere, type Criterion, type LookupFilterDraft } from './lookup-filter';

interface LookupFilterPartProps {
  readonly filter: LookupFilterDraft | null;
  /** The object with the lookup, and the one it points to. */
  readonly object: string;
  readonly target: string;
  readonly error: string | null;
  readonly onChange: (filter: LookupFilterDraft | null) => void;
}

const NOT_APPLIED = 'A criterion of this filter starts from a field that is not on the looked-up record. The filter is kept as it is, but it filters nothing and stops no save.';

/** "Lookup Filter": which records the lookup offers, and whether another one can still be saved. */
export function LookupFilterPart({ filter: f, object, target, error, onChange }: LookupFilterPartProps) {
  const own = useDescribe(object);
  const other = useDescribe(target);
  const user = useDescribe('User');
  const labelOf = useObjectLabels();
  const intro = 'With a filter the lookup offers only the records that fit.';
  if (!f) return <section className="ob-lookup-filter"><h3 className="ob-bar">Lookup Filter</h3><p>{intro}</p><Button onClick={() => onChange(newLookupFilter())}>Show Filter Settings</Button></section>;
  const change = (more: Partial<LookupFilterDraft>): void => onChange({ ...f, ...more });
  // Logic somebody wrote stays when a criterion comes or goes; the check says which number no longer fits.
  const setRows = (rows: readonly Criterion[]): void => change({ rows });
  return (
    <section className="ob-lookup-filter" aria-label="Lookup Filter">
      <h3 className="ob-bar">Lookup Filter</h3>
      <p>{intro} <Button variant="base" onClick={() => onChange(null)}>Clear Filter Criteria</Button></p>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      {f.rows.some(startsElsewhere) ? <InlineAlert variant="warning">{NOT_APPLIED}</InlineAlert> : null}
      <h4>Filter Criteria</h4>
      {own && other ? (
        <div className="ob-filters">
          {f.rows.map((row, i) => (
            <div key={i} className="ob-filter-row" role="group" aria-label={`Criterion ${i + 1}`}>
              <span className="ob-filter-number">{i + 1}.</span>
              <CriterionInputs row={row} fields={other.fields} own={own} user={user?.fields ?? []} onChange={(next) => setRows(f.rows.map((r, n) => (n === i ? next : r)))} />
              <ButtonIcon icon="utility:close" size="small" label={`Delete criterion ${i + 1}`} onClick={() => setRows(f.rows.filter((_, n) => n !== i))} />
            </div>
          ))}
          <div className="ob-buttons">
            <Button icon="utility:add" disabled={f.rows.length >= 10} onClick={() => setRows([...f.rows, newCriterion()])}>Add Row</Button>
            {f.rows.length > 1 || f.logic !== null ? <Button variant="base" onClick={() => change({ logic: f.logic === null ? everyRow(f.rows.length) : null })}>{f.logic === null ? 'Add Filter Logic...' : 'Clear Filter Logic'}</Button> : null}
          </div>
          {f.logic === null ? null : <Input label="Filter Logic" className="ob-narrow" value={f.logic} hint="Example: 1 AND (2 OR 3)" onChange={(logic) => change({ logic })} />}
        </div>
      ) : null}
      <RadioGroup label="Filter Type" value={f.optional ? 'optional' : 'required'} onChange={(v) => change({ optional: v === 'optional' })}
        options={[{ value: 'required', label: 'Required. Only a record that fits can be saved.' }, { value: 'optional', label: 'Optional. Another record can still be chosen.' }]} />
      {f.optional ? null : (
        <div className="ob-inline">
          <Textarea label="If it doesn't, display this error message on save" maxLength={255} value={f.errorMessage} onChange={(errorMessage) => change({ errorMessage })} />
          <Button variant="base" onClick={() => change({ errorMessage: LOOKUP_FILTER_MESSAGE })}>Reset to default message</Button>
        </div>
      )}
      <Textarea label="Lookup Window Text" maxLength={255} hint={`Add this informational message to the lookup window of ${labelOf(target)}.`} value={f.infoMessage} onChange={(infoMessage) => change({ infoMessage })} />
      <Checkbox label="Active" checked={f.active} onChange={(active) => change({ active })} />
    </section>
  );
}

interface CriterionInputsProps {
  readonly row: Criterion;
  readonly fields: readonly FieldDef[];
  readonly own: DescribeView;
  readonly user: readonly FieldDef[];
  readonly onChange: (row: Criterion) => void;
}
function CriterionInputs({ row, fields, own, user, onChange }: CriterionInputsProps) {
  const choices = comparedWith(fields.find((f) => f.name === row.field), own, user);
  // The path of an imported filter may go through a lookup; it stays choosable as it is.
  const options = row.valueField && !choices.some((c) => c.value === row.valueField) ? [...choices, { value: row.valueField, label: comparedWords(row.valueField, own, user) }] : choices;
  const { valueField, ...plain } = row;
  return (
    <FilterInputs row={plain} fields={withHeld(fields, row.field)} onChange={(next) => onChange({ ...next, valueField: valueField !== null && next.field !== row.field ? '' : valueField })}
      around={(value) => (
        <>
          <Combobox label="Value/Field" required options={[{ value: 'value', label: 'Value' }, { value: 'field', label: 'Field' }]} value={valueField === null ? 'value' : 'field'} onChange={(v) => onChange({ ...row, valueField: v === 'field' ? valueField ?? '' : null })} />
          {valueField === null ? value : <Combobox label="Compare With" required searchable placeholder={row.field ? 'Search fields...' : 'Choose the field first'} disabled={!row.field} options={options} value={valueField || null} onChange={(v) => onChange({ ...row, valueField: v ?? '' })} />}
        </>
      )} />
  );
}

/** A path such as `Account.Name`, which a filter from elsewhere may hold, is shown as it is written. */
const withHeld = (fields: readonly FieldDef[], held: string): readonly FieldDef[] => (!held || fields.some((f) => f.name === held) ? fields : [...fields, { name: held, label: held, type: 'string' } as FieldDef]);

/** The filter on the page of the field. */
export function LookupFilterFacts({ filter: f, object, target }: { readonly filter: LookupFilterDraft; readonly object: string; readonly target: string }) {
  const own = useDescribe(object);
  const other = useDescribe(target);
  const user = useDescribe('User');
  const labelOf = useObjectLabels();
  const line = (row: Criterion): string => {
    const field = other?.fields.find((x) => x.name === row.field);
    const against = row.valueField === null ? valueWords(field, row.value) : comparedWords(row.valueField, own, user?.fields ?? []);
    return `${labelOf(target)}: ${field?.label ?? row.field} ${operatorWords(row.operation)} ${against}`;
  };
  return (
    <Facts title="Lookup Filter" rows={[
      f.rows.some(startsElsewhere) ? ['Not Applied', NOT_APPLIED] : null,
      ['Filter Criteria', <ol key="c" className="ob-criteria">{f.rows.map((row, i) => <li key={i}>{line(row)}</li>)}</ol>], ['Filter Logic', f.logic ?? ''],
      ['Filter Type', f.optional ? 'Optional' : 'Required'], ['Active', <Tick key="a" on={f.active} label="Active" />],
      f.optional ? null : ['Error Message', f.errorMessage], ['Lookup Window Text', f.infoMessage],
    ]} />
  );
}
