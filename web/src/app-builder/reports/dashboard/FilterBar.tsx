import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { ButtonIcon, Combobox } from '../../../ui';
import { filtersOf } from '../model/dashboard';

export interface FilterBarProps {
  readonly body: JsonObject;
  readonly chosen: readonly (number | null)[];
  readonly onChange: (chosen: readonly (number | null)[]) => void;
  /** In the builder: the pencil and the X of a filter. */
  readonly onEdit?: (at: number) => void;
  readonly onRemove?: (at: number) => void;
}
const ALL = 'all';
/** The filters under the title of a dashboard. */
export function FilterBar({ body, chosen, onChange, onEdit, onRemove }: FilterBarProps) {
  const filters = filtersOf(body);
  if (filters.length === 0) return null;
  return (
    <div className="rp-dash-filters" role="group" aria-label="Dashboard filters">
      {filters.map((f, i) => (
        <div key={i} className="rp-dash-filter">
          <Combobox label={f.name} options={[{ value: ALL, label: 'All' }, ...f.values.map((v, n) => ({ value: String(n), label: v.label }))]} value={chosen[i] === null || chosen[i] === undefined ? ALL : String(chosen[i])} onChange={(v) => onChange(filters.map((_, n) => (n === i ? (v && v !== ALL ? Number(v) : null) : chosen[n] ?? null)))} />
          {onEdit ? <ButtonIcon icon="utility:edit" size="small" label={`Edit filter ${f.name}`} onClick={() => onEdit(i)} /> : null}
          {onRemove ? <ButtonIcon icon="utility:close" size="small" label={`Delete filter ${f.name}`} onClick={() => onRemove(i)} /> : null}
        </div>
      ))}
    </div>
  );
}
