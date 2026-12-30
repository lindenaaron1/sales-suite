import { useState } from 'react';
import { ButtonIcon, SearchInput, useDraggable } from '../../../ui';
import { isNumber, type FieldBook, type ReportField } from '../model/fields';

/** What a dragged field brings along, from the panel and from the outline. */
export interface DraggedField { readonly field: string; readonly isDate: boolean; readonly groupable: boolean }

export interface FieldsPanelProps {
  readonly book: FieldBook;
  readonly isUsed: (field: string) => boolean;
  readonly onAdd: (field: ReportField) => void;
  readonly onClose: () => void;
  readonly disabled: boolean;
}
/** Every field of the report type: double-click or drag one into the report. */
export function FieldsPanel({ book, isUsed, onAdd, onClose, disabled }: FieldsPanelProps) {
  const [find, setFind] = useState('');
  const words = find.trim().toLowerCase();
  const sections = new Map<string, ReportField[]>();
  for (const f of book.all) if (!words || f.label.toLowerCase().includes(words)) sections.set(f.section, [...(sections.get(f.section) ?? []), f]);
  return (
    <aside className="rp-fields" aria-label="Fields">
      <header><h2>Fields</h2><ButtonIcon icon="utility:left" label="Collapse Fields" size="small" onClick={onClose} /></header>
      <div className="rp-fields-find"><SearchInput label="Search all fields" placeholder="Search all fields..." value={find} onChange={setFind} /></div>
      <div className="rp-fields-list">
        {[...sections].map(([label, fields], i) => (
          <details key={label} open={i < 2 || words !== ''}>
            <summary>{label} ({fields.length})</summary>
            {fields.map((f) => <PanelField key={f.name} field={f} used={isUsed(f.name)} disabled={disabled} onAdd={() => onAdd(f)} />)}
          </details>
        ))}
        {sections.size === 0 ? <p className="rp-note">No fields match.</p> : null}
      </div>
    </aside>
  );
}

function PanelField({ field, used, disabled, onAdd }: { readonly field: ReportField; readonly used: boolean; readonly disabled: boolean; readonly onAdd: () => void }) {
  const drag = useDraggable<DraggedField>({ id: `field ${field.name}`, label: field.label, data: { field: field.name, isDate: field.isDate, groupable: field.groupable } }, disabled);
  return (
    <div className="rp-field" data-used={used || undefined} {...drag.itemProps}>
      <span className="rp-field-kind" aria-hidden="true">{field.made ? 'fx' : isNumber(field) ? '#' : field.isDate ? 'D' : field.type === 'boolean' ? '✓' : 'A'}</span>
      <span className="rp-field-name" title={field.label} {...drag.handleProps} onDoubleClick={disabled || used ? undefined : onAdd}>{field.label}</span>
      {used || disabled ? null : <ButtonIcon icon="utility:add" size="x-small" label={`Add ${field.label}`} onClick={onAdd} />}
    </div>
  );
}
