import type { RecordView } from '../../../../packages/platform/src/api.js';
import { Button, DataTable, Illustration, Modal, type Column } from '../../ui';
import { useButtonText, useCrm, useDescribe, useLoad, useObject } from '../api/context';
import { labelOf } from '../fields/kinds';
import { useLinks } from '../nav/context';
import type { ActionWindowProps } from '../record/actions';
import { Answer } from '../ui/Stencil';

export function FindDuplicatesAction({ object, ids, onClose }: ActionWindowProps) {
  const crm = useCrm();
  const words = useButtonText();
  const links = useLinks();
  const def = useObject(object);
  const describe = useDescribe(object);
  const id = ids[0] ?? null;

  const found = useLoad(id, async () => {
    const mine = await crm.record(object, id!);
    const { matches, columns } = await crm.duplicates(object, mine.values);
    return { mine, columns, others: matches.filter((m) => m.id !== id) };
  });
  return (
    <Modal title={words('FindDup')} size="medium" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <Answer of={found}>{({ mine, others, columns }) => (others.length === 0
        ? <Illustration title="No potential duplicates found." />
        : (
          <>
            <p className="dl-convert-words">{others.length === 1 ? `We found 1 potential duplicate of this ${def?.label}.` : `We found ${others.length} potential duplicates of this ${def?.label}.`} The first row is the record you came from.</p>
            <DataTable label="Potential Duplicates" rows={[mine, ...others]} rowId={(r) => r.id} activeRow={mine.id}
              columns={columns.map((path, i): Column<RecordView> => ({
                id: path, label: labelOf(describe, path), noMenu: true, text: (r) => r.display[path] ?? '',
                render: (r) => (i === 0 ? <a href={links.record(r.object, r.id)} target="_blank" rel="opener">{r.display[path] || '(no name)'}</a> : r.display[path] ?? ''),
              }))} />
          </>
        ))}</Answer>
    </Modal>
  );
}
