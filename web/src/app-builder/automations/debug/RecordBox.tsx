import { useState } from 'react';
import { InlineAlert, Lookup, type FieldProps, type LookupItem } from '../../../ui';
import { useCrm, useLoad, useSession } from '../../frame/context';

interface RecordBoxProps extends FieldProps {
  readonly object: string;
  readonly value: LookupItem | null;
  readonly onChange: (item: LookupItem | null) => void;
}
/** Finds a record for Debug and Run. */
export function RecordBox({ object, value, onChange, ...field }: RecordBoxProps) {
  const crm = useCrm();
  const def = useSession().objects.find((o) => o.name === object);
  const [asked, setAsked] = useState('');
  const find = async (search: string): Promise<readonly LookupItem[]> => {
    const name = def?.nameField ?? 'Name';
    const { records } = await crm.query({ object, fields: ['Id', name], ...(search && { search }), limit: 20 });
    return records.map((r) => ({ id: r.id, label: String(r.values[name] ?? r.id), description: def?.label ?? object }));
  };
  const recent = useLoad(`records to try ${object}`, () => find(''));
  const found = useLoad(asked ? `records to try ${object} ${asked}` : null, () => find(asked));
  return (
    <>
      <Lookup {...field} objectPlural="records" placeholder="Search records..." value={value} onChange={onChange} onSearch={setAsked} results={found.data ?? []} recent={recent.data ?? []} loading={found.loading} />
      {recent.error ? <InlineAlert variant="error">{recent.error}</InlineAlert> : recent.data?.length === 0 ? <p className="lb-weak">There is no record yet.</p> : null}
    </>
  );
}
