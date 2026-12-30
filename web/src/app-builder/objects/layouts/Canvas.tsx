import { Fragment } from 'react';
import { ButtonIcon, DropLine, useDraggable, useDroppable } from '../../../ui';
import { labelOf } from '../../../sales/fields/kinds';
import type { DescribeView, FieldDef, LayoutRelatedList, ObjectDef } from '../../engine';
import { useDescribe } from '../../frame/context';
import { pathTo } from '../../frame/routes';
import { Go } from '../shared';
import { mustStay, type LayoutDraft, type SectionDraft, type Slot } from './model';
import { defaultColumns, rowObject } from './related';
import { draggedOf, SectionColumns, type CanvasActions, type Dragged } from './SectionCanvas';

const is = (what: Dragged['what']) => (data: unknown): boolean => (data as Partial<Dragged>).what === what;

interface LayoutCanvasProps extends Omit<CanvasActions, 'onProperties' | 'onBehavior'> {
  readonly object: ObjectDef;
  readonly draft: LayoutDraft;
  readonly describe: DescribeView | null;
  readonly fieldOf: (name: string) => FieldDef | undefined;
  readonly actionLabel: (name: string) => string;
  readonly listLabel: (name: string) => string;
  readonly disabled: boolean;
  readonly onProperties: (slot: Slot) => void;
  readonly onSection: (section: SectionDraft) => void;
  readonly onRemoveSection: (section: SectionDraft) => void;
  readonly onPlaceSection: (id: string | null, index: number) => void;
  readonly onPlaceAction: (name: string, index: number) => void;
  readonly onRemoveAction: (name: string) => void;
  readonly onPlaceList: (name: string, index: number) => void;
  readonly onList: (list: LayoutRelatedList) => void;
  readonly onRemoveList: (name: string) => void;
}

/** The layout itself: the actions, the sections with their fields, the related lists. */
export function LayoutCanvas(p: LayoutCanvasProps) {
  const { object, draft, disabled } = p;
  const sections = useDroppable({ id: 'sections', label: 'Sections', accepts: is('section'), onDrop: (s, index) => { const d = draggedOf(s); if (d.what === 'section') p.onPlaceSection(d.id, index); } });
  const lists = useDroppable({ id: 'lists', label: 'Related Lists', accepts: is('list'), onDrop: (s, index) => { const d = draggedOf(s); if (d.what === 'list') p.onPlaceList(d.name, index); } });
  return (
    <div className="ob-canvas">
      <h2 className="ob-sample">{object.label} Sample</h2>
      <section className="ob-block"><h3>Highlights Panel</h3><p>Its fields come from the object's primary compact layout. <Go to={pathTo('objects', object.name, 'compact-layouts')}>Customize the highlights panel</Go></p></section>
      <section className="ob-block">
        <h3>Buttons and Actions</h3>
        <p className="lb-weak">The buttons of the Highlights Panel, in this order, when its page has no dynamic actions.</p>
        <ActionStrip {...p} />
      </section>
      <h3 className="ob-canvas-title">{object.label} Detail</h3>
      <div className={sections.ready ? 'ob-sections ob-sections_ready' : 'ob-sections'} {...sections.dropProps}>
        {draft.sections.map((s, i) => <Fragment key={s.id}>{sections.index === i ? <DropLine /> : null}<SectionBox section={s} {...p} /></Fragment>)}
        {sections.index === draft.sections.length ? <DropLine /> : null}
        {draft.sections.length === 0 ? <p className="ob-empty">Drag a Section here, then put fields in it.</p> : null}
      </div>
      <h3 className="ob-canvas-title">Related Lists</h3>
      <div className={lists.ready ? 'ob-sections ob-sections_ready' : 'ob-sections'} {...lists.dropProps}>
        {draft.lists.map((l, i) => <Fragment key={l.relatedList}>{lists.index === i ? <DropLine /> : null}<ListBox list={l} label={l.label || p.listLabel(l.relatedList)} disabled={disabled} onList={p.onList} onRemove={p.onRemoveList} /></Fragment>)}
        {lists.index === draft.lists.length ? <DropLine /> : null}
        {draft.lists.length === 0 ? <p className="ob-empty">Drag related lists here.</p> : null}
      </div>
    </div>
  );
}

function ActionStrip({ draft, disabled, actionLabel, onPlaceAction, onRemoveAction }: LayoutCanvasProps) {
  const drop = useDroppable({ id: 'actions', label: 'Actions', axis: 'x', accepts: is('action'), onDrop: (s, index) => { const d = draggedOf(s); if (d.what === 'action') onPlaceAction(d.name, index); } });
  return (
    <ul className={drop.ready ? 'ob-actions ob-sections_ready' : 'ob-actions'} aria-label="Actions" {...drop.dropProps}>
      {draft.actions.map((a, i) => <Fragment key={a.name}>{drop.index === i ? <li role="presentation"><DropLine axis="x" /></li> : null}<ActionChip name={a.name} label={actionLabel(a.name)} disabled={disabled} onRemove={onRemoveAction} /></Fragment>)}
      {drop.index === draft.actions.length ? <li role="presentation"><DropLine axis="x" /></li> : null}
      {draft.actions.length === 0 ? <li className="lb-weak">None. The standard buttons Edit, Delete and Clone show.</li> : null}
    </ul>
  );
}

function ActionChip({ name, label, disabled, onRemove }: { readonly name: string; readonly label: string; readonly disabled: boolean; readonly onRemove: (name: string) => void }) {
  const { itemProps, handleProps, dragging } = useDraggable<Dragged>({ id: `action ${name}`, label, data: { what: 'action', name } }, disabled);
  return <li {...itemProps} className={dragging ? 'ob-chip ob-slot_moving' : 'ob-chip'}><span {...handleProps}>{label}</span>{disabled ? null : <ButtonIcon icon="utility:close" size="xx-small" label={`Remove ${label}`} onClick={() => onRemove(name)} />}</li>;
}

function SectionBox({ section, disabled, fieldOf, onSection, onRemoveSection, onDrop, onRemove, onProperties }: LayoutCanvasProps & { readonly section: SectionDraft }) {
  const { itemProps, handleProps, dragging } = useDraggable<Dragged>({ id: section.id, label: `Section ${section.label}`, data: { what: 'section', id: section.id } }, disabled);
  const hidden = [section.onDetail ? null : 'detail page', section.onEdit ? null : 'edit page'].filter(Boolean).join(' and ');
  return (
    <section {...itemProps} className={dragging ? 'ob-section ob-slot_moving' : 'ob-section'} aria-label={section.label}>
      <header>
        <h4 {...handleProps}>{section.label}{hidden ? <span className="lb-weak"> (Header not visible on {hidden})</span> : null}</h4>
        {disabled ? null : <><ButtonIcon icon="utility:settings" size="small" label={`${section.label} properties`} onClick={() => onSection(section)} /><ButtonIcon icon="utility:close" size="small" label={`Remove section ${section.label}`} onClick={() => onRemoveSection(section)} /></>}
      </header>
      <SectionColumns section={section} fieldOf={fieldOf} disabled={disabled} mustStay={mustStay} onDrop={onDrop} onRemove={onRemove} onProperties={onProperties} onBehavior={() => undefined} />
    </section>
  );
}

interface ListBoxProps {
  readonly list: LayoutRelatedList;
  readonly label: string;
  readonly disabled: boolean;
  readonly onList: (list: LayoutRelatedList) => void;
  readonly onRemove: (name: string) => void;
}
function ListBox({ list, label, disabled, onList, onRemove }: ListBoxProps) {
  const { itemProps, handleProps, dragging } = useDraggable<Dragged>({ id: `list ${list.relatedList}`, label, data: { what: 'list', name: list.relatedList } }, disabled);
  const row = rowObject(list.relatedList);
  const describe = useDescribe(row);
  const columns = list.fields ?? defaultColumns(list.relatedList);
  return (
    <section {...itemProps} className={dragging ? 'ob-section ob-slot_moving' : 'ob-section'} aria-label={label}>
      <header>
        <h4 {...handleProps}>{label}</h4>
        {disabled ? null : <><ButtonIcon icon="utility:settings" size="small" label={`${label} properties`} onClick={() => onList(list)} /><ButtonIcon icon="utility:close" size="small" label={`Remove ${label}`} onClick={() => onRemove(list.relatedList)} /></>}
      </header>
      {row ? <table className="lb-table"><thead><tr>{columns.map((c) => <th key={c} scope="col">{labelOf(describe, c)}</th>)}</tr></thead><tbody><tr>{columns.map((c) => <td key={c}>Sample Text</td>)}</tr></tbody></table> : null}
    </section>
  );
}
