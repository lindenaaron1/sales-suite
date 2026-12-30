import { useState } from 'react';
import { Button, Combobox, Modal } from '../../../ui';
import type { FieldBook } from '../model/fields';
import type { GroupCell } from '../view/table-model';

export interface DrillWindowProps {
  readonly cell: GroupCell;
  readonly book: FieldBook;
  readonly onDrill: (by: { readonly field: string; readonly isDate: boolean } | null) => void;
  readonly onClose: () => void;
}
/** "Drill Down": the report for one group only, grouped by something else. */
export function DrillWindow({ cell, book, onDrill, onClose }: DrillWindowProps) {
  const [by, setBy] = useState<string | null>(null);
  const field = book.find(by);
  return (
    <Modal title="Drill Down" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" onClick={() => onDrill(field ? { field: field.name, isDate: field.isDate } : null)}>Apply</Button></>}>
      <div className="lb-form">
        <p>Shows only the records of <strong>{cell.path.map((g) => g.label).join(', ')}</strong>.</p>
        <Combobox label="Group By" searchable noneOption placeholder="As it is now" options={book.options((f) => f.groupable)} value={by} onChange={setBy} />
      </div>
    </Modal>
  );
}
