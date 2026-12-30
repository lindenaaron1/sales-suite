import { useRef, useState } from 'react';
import type { DescribeView } from '../../../../packages/platform/src/api.js';
import type { FilterItem } from '../../../../packages/platform/src/contracts.js';
import { Button, ButtonIcon, CheckboxToggle, Combobox, inSentence, Popover } from '../../ui';
import { PeoplePicker } from '../../team/PeoplePicker';
import { fieldNamed, useAllowed } from '../api/context';
import type { Asked } from './use-view';

const CREATED = [['ALL', 'All Time'], ['TODAY', 'Today'], ['THIS_WEEK', 'This Week'], ['THIS_MONTH', 'This Month'], ['THIS_QUARTER', 'This Quarter'], ['LAST_QUARTER', 'Last Quarter'], ['THIS_YEAR', 'This Year'], ['LAST_YEAR', 'Last Year']]
  .map(([value, label]) => ({ value: value!, label: label! }));

export interface FilterStripProps { readonly filterFields: readonly string[]; readonly describe: DescribeView; readonly asked: Asked; readonly onChange: (change: Partial<Asked>) => void }

export function FilterStrip({ filterFields, describe, asked, onChange }: FilterStripProps) {
  const [funnel, setFunnel] = useState(false);
  const button = useRef<HTMLSpanElement>(null);
  const plural = describe.labelPlural;
  const { team } = useAllowed();
  const chosen = (field: string): readonly string[] => (asked.filters.find((f) => f.field === field)?.value as readonly string[] | undefined) ?? [];
  const pick = (field: string, values: readonly string[]): void => {
    const rest: FilterItem[] = asked.filters.filter((f) => f.field !== field);
    onChange({ filters: values.length ? [...rest, { field, operator: 'in', value: values }] : rest });
  };
  return (
    <div className="dl-view-strip">
      <Combobox label="Created" options={CREATED} value={asked.created} onChange={(created) => created && onChange({ created })} />
      {team && <PeoplePicker label="Owner" none="Everybody" value={asked.ownerId} onChange={(ownerId) => onChange({ ownerId })} />}
      <CheckboxToggle label={`Important ${plural}`} helpText={`Shows the ${inSentence(plural)} you mark as important. If you filter your view, the same filters apply.`} checked={asked.important} onChange={(important) => onChange({ important })} />
      <span ref={button} className="dl-view-funnel">
        <ButtonIcon icon="utility:filterList" label={funnel ? 'Hide filters' : 'Show filters'} variant="border-filled" selected={funnel || asked.filters.length > 0} onClick={() => setFunnel(!funnel)} />
      </span>
      {funnel && (
        <Popover open anchor={button} title="Filters" align="end" onClose={() => setFunnel(false)} footer={<Button disabled={!asked.filters.length} onClick={() => onChange({ filters: [] })}>Clear All Filters</Button>}>
          <div className="dl-form">
            {filterFields.map((name) => {
              const field = fieldNamed(describe, name);
              return field && <Combobox key={name} multiple label={field.label} options={(field.picklist ?? []).map((p) => ({ value: p.value, label: p.label }))} value={[...chosen(name)]} onChange={(v) => pick(name, v)} />;
            })}
          </div>
        </Popover>
      )}
    </div>
  );
}
