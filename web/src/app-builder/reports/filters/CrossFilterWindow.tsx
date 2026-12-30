import { useState } from 'react';
import type { FilterOperator, JsonObject } from '../../../../../packages/platform/src/contracts';
import { objects, text } from '../../../../../packages/platform/src/reports/body';
import { useDescribe, useSession } from '../../../sales/api/context';
import { Button, Combobox, Modal, RadioGroup, Spinner } from '../../../ui';
import { FilterList } from '../../objects/filters/FilterInputs';
import type { FilterRow } from '../../objects/filters/rows';
import { MOST, readEntry } from '../model/report';
import { useAskToClose, useDiffers } from '../../frame/leave';

interface Child { readonly object: string; readonly lookup: string; readonly label: string }

/** Every object with a lookup to this one: a report can ask for records with or without them. */
function useChildren(base: string): readonly Child[] | null {
  const { objects: known } = useSession();
  const describe = useDescribe(base);
  if (!describe) return null;
  const all = describe.childRelationships.filter((c) => known.some((o) => o.name === c.object));
  return all.map(({ object, field }) => {
    const { labelPlural } = known.find((o) => o.name === object)!;
    return { object, lookup: field, label: all.filter((c) => c.object === object).length > 1 ? `${labelPlural} (${field})` : labelPlural };
  }).sort((a, b) => a.label.localeCompare(b.label));
}

export interface CrossFilterWindowProps {
  /** The report type's main object. */
  readonly base: string;
  readonly baseLabel: string;
  readonly item: JsonObject | null;
  readonly onApply: (item: JsonObject) => void;
  readonly onClose: () => void;
}
/** "Leads with Activities": records that have, or lack, others that point at them. */
export function CrossFilterWindow({ base, baseLabel, item, onApply, onClose }: CrossFilterWindowProps) {
  const children = useChildren(base);
  const [operation, setOperation] = useState<'with' | 'without'>(text(item?.['operation'])?.toLowerCase() === 'without' ? 'without' : 'with');
  const [child, setChild] = useState(item ? `${text(item['relatedTable']) ?? ''}.${text(item['relatedTableJoinColumn']) ?? ''}` : null);
  const [rows, setRows] = useState<readonly FilterRow[]>(objects(item?.['criteriaItems']).map(readEntry).map((e) => ({ field: e.column, operation: e.operator as FilterOperator, value: e.value })));
  const [tried, setTried] = useState(false);
  const [object, lookup] = child?.split('.') ?? [];
  const describe = useDescribe(object);
  const most = rows.length > MOST.crossFilterCriteria;
  const missing = rows.some((r) => !r.field);
  const apply = (): void => {
    setTried(true);
    if (!object || !lookup || most || missing) return;
    onApply({ ...item, operation, primaryTableColumn: null, relatedTable: object, relatedTableJoinColumn: lookup, criteriaItems: rows.map((r) => ({ column: r.field, operator: r.operation, value: r.value })) });
  };
  const { close } = useAskToClose(useDiffers(operation, child, rows), onClose);
  return (
    <Modal title={item ? 'Edit Cross Filter' : 'Add Cross Filter'} size="medium" requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" onClick={apply}>Apply</Button></>}>
      <div className="lb-form">
        <RadioGroup label={`Show ${baseLabel}`} look="button" options={[{ value: 'with', label: 'with' }, { value: 'without', label: 'without' }]} value={operation} onChange={(v) => setOperation(v as 'with' | 'without')} />
        {children ? <Combobox label="Secondary Object" required searchable options={children.map((c) => ({ value: `${c.object}.${c.lookup}`, label: c.label }))} value={child} error={tried && !child ? 'Choose what the records are compared with.' : null} onChange={(c) => { setChild(c); setRows([]); }} /> : <Spinner size="small" />}
        {describe ? <FilterList label={`Filters on ${describe.labelPlural}`} rows={rows} fields={describe.fields} onChange={setRows} error={most ? `A cross filter can have at most ${MOST.crossFilterCriteria} filters.` : tried && missing ? 'Choose a field for every filter.' : null} /> : null}
      </div>
    </Modal>
  );
}
