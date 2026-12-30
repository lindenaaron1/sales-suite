import { Fragment } from 'react';
import { ButtonIcon, DropLine, MenuButton, useDraggable, useDroppable, type DragSource } from '../../../ui';
import type { FieldDef } from '../../engine';
import type { Behavior, SectionDraft, Slot } from './model';

/** What is being dragged, from the palette or on the layout. */
export type Dragged =
  | { readonly what: 'field'; readonly field: string }
  | { readonly what: 'space' }
  | { readonly what: 'slot'; readonly id: string }
  | { readonly what: 'section'; readonly id: string | null }
  | { readonly what: 'action'; readonly name: string }
  | { readonly what: 'list'; readonly name: string };
export const draggedOf = (source: DragSource): Dragged => source.data as Dragged;
const fitsColumn = (data: unknown): boolean => ['field', 'space', 'slot'].includes((data as Partial<Dragged>).what ?? '');

const SAMPLES: Partial<Record<FieldDef['type'], string>> = {
  boolean: '☐', currency: '$123.45', date: '12/21/2026', datetime: '12/21/2026, 9:41 AM', double: '3,105', int: '3,105', percent: '12%', email: 'sarah.sample@example.com', phone: '555-0100', url: 'www.example.com', time: '9:41 AM', location: '41.88, -87.63',
  reference: 'Sarah Sample', autonumber: 'GEN-2004-001234', address: '1 Example Street',
};
/** The made-up value a field shows in the editor. */
export const sampleOf = (field: FieldDef | undefined): string => (field && (SAMPLES[field.resultType ?? field.type] ?? field.picklist?.[0]?.label)) || 'Sample Text';

export interface CanvasActions {
  readonly onDrop: (dragged: Dragged, section: string, column: number, index: number) => void;
  readonly onRemove: (slot: Slot) => void;
  readonly onBehavior: (slot: Slot, behavior: Behavior) => void;
  /** Opens "Field Properties"; without it the three choices are in a menu. */
  readonly onProperties?: (slot: Slot) => void;
}
interface SectionColumnsProps extends CanvasActions {
  readonly section: Pick<SectionDraft, 'id' | 'label' | 'columns'>;
  readonly fieldOf: (name: string) => FieldDef | undefined;
  readonly disabled?: boolean;
  /** Fields without a Remove button. */
  readonly mustStay?: (field: FieldDef) => boolean;
}
/** The one or two columns of a section, with a place for each field. */
export function SectionColumns({ section, ...rest }: SectionColumnsProps) {
  return <div className={section.columns.length === 1 ? 'ob-section-columns ob-section-columns_one' : 'ob-section-columns'}>{section.columns.map((slots, column) => <SlotColumn key={column} section={section} slots={slots} column={column} {...rest} />)}</div>;
}

interface SlotColumnProps extends SectionColumnsProps { readonly slots: readonly Slot[]; readonly column: number }
function SlotColumn({ section, slots, column, onDrop, ...rest }: SlotColumnProps) {
  const drop = useDroppable({ id: `${section.id}:${column}`, label: `${section.label}, column ${column + 1}`, accepts: fitsColumn, onDrop: (s, index) => onDrop(draggedOf(s), section.id, column, index) });
  return (
    <ul className={drop.ready ? 'ob-slots ob-slots_ready' : 'ob-slots'} aria-label={`${section.label}, column ${column + 1}`} {...drop.dropProps}>
      {slots.map((slot, i) => <Fragment key={slot.id}>{drop.index === i ? <li role="presentation"><DropLine /></li> : null}<SlotRow slot={slot} {...rest} /></Fragment>)}
      {drop.index === slots.length ? <li role="presentation"><DropLine /></li> : null}
    </ul>
  );
}

const BEHAVIORS: readonly { readonly id: Behavior; readonly label: string }[] = [{ id: 'Edit', label: 'Can be edited' }, { id: 'Required', label: 'Required' }, { id: 'Readonly', label: 'Read-Only' }];

function SlotRow({ slot, fieldOf, disabled = false, mustStay, onRemove, onBehavior, onProperties }: Omit<SectionColumnsProps, 'section' | 'onDrop'> & { readonly slot: Slot }) {
  const field = slot.field ? fieldOf(slot.field) : undefined;
  const label = slot.field ? field?.label ?? slot.field : 'Blank Space';
  const { itemProps, handleProps, dragging } = useDraggable<Dragged>({ id: slot.id, label, data: { what: 'slot', id: slot.id } }, disabled);
  const required = slot.behavior === 'Required' || field?.required === true;
  const readOnly = slot.behavior === 'Readonly' || (field?.updateable === false && field.createable === false);
  return (
    <li {...itemProps} className={`ob-slot${dragging ? ' ob-slot_moving' : ''}${slot.field ? '' : ' ob-slot_space'}`}>
      <div {...handleProps} className="ob-slot-grip" onDoubleClick={() => { if (slot.field && !disabled) onProperties?.(slot); }}>
        {slot.field ? (
          <>
            <span className="ob-slot-label">{required ? <abbr className="slds-required" title="required">*</abbr> : null}{label}</span>
            <span className="ob-slot-sample">{sampleOf(field)}{readOnly ? <span className="lb-weak"> (read-only)</span> : null}</span>
          </>
        ) : <span className="lb-weak">Blank Space</span>}
      </div>
      {disabled ? null : (
        <span className="ob-slot-tools">
          {slot.field ? onProperties
            ? <ButtonIcon icon="utility:settings" size="small" label={`${label} properties`} onClick={() => onProperties(slot)} />
            : <MenuButton icon="utility:settings" size="small" label={`${label} properties`} items={BEHAVIORS.map((b) => ({ id: b.id, label: b.label, checked: slot.behavior === b.id, onSelect: () => onBehavior(slot, b.id) }))} /> : null}
          {field && mustStay?.(field) ? null : <ButtonIcon icon="utility:close" size="small" label={`Remove ${label}`} onClick={() => onRemove(slot)} />}
        </span>
      )}
    </li>
  );
}
