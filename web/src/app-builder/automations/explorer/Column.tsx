import { useEffect, useId, useState, type ReactNode } from 'react';
import { Badge, Button, cx, Icon, InlineAlert, SortableList, type Draggable } from '../../../ui';
import { LAST_ORDER, type ProgramStep, type TriggeredFlow } from '../flow';
import { readOrder } from './model';

export const orderText = (order: number | null): string => (order === null ? 'No Trigger Order' : `Trigger Order ${order}`);

interface ColumnProps {
  readonly title: string;
  readonly when: string;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}
export function Column({ title, when, actions, children }: ColumnProps) {
  return (
    <section className="fb-order-column" aria-label={title}>
      <header><div><h2>{title}</h2><p className="lb-weak">{when}</p></div>{actions}</header>
      {children}
    </section>
  );
}

interface FlowCardProps {
  readonly flow: TriggeredFlow;
  /** Its place in the column; null where the program promises no order. */
  readonly place: number | null;
  readonly chosen: boolean;
  readonly onChoose: () => void;
  /** Instead of the Trigger Order. */
  readonly note?: string;
}
export function FlowCard({ flow, place, chosen, onChoose, note }: FlowCardProps) {
  return (
    <li className={cx('fb-order-card', chosen && 'fb-order-card_on')}>
      {place === null ? null : <span className="fb-order-place">{place}</span>}
      <div>
        <button type="button" className="fb-order-name" aria-pressed={chosen} onClick={onChoose}>{flow.label}</button>
        <p className="lb-weak">{flow.locked ? <Icon name="utility:lock" size="xx-small" title={flow.locked} /> : null} {note ?? orderText(flow.order)}</p>
      </div>
      <span className="fb-order-version"><Badge tone={flow.active ? 'success' : 'default'}>{flow.active ? 'Active' : 'Inactive'}</Badge> V{flow.version}</span>
    </li>
  );
}

export function StepCard({ step, place }: { readonly step: ProgramStep; readonly place: number }) {
  return (
    <li className="fb-order-card fb-order-card_program">
      <span className="fb-order-place">{place}</span>
      <div>
        <p><Icon name="utility:lock" size="xx-small" title="A rule of the program. It can't be moved." /> <strong>{step.label}</strong> <span className="lb-weak">(rule of the program)</span></p>
        <ul>{step.lines.map((l) => <li key={l}>{l}</li>)}</ul>
      </div>
    </li>
  );
}

interface EditListProps {
  readonly title: string;
  readonly flows: readonly TriggeredFlow[];
  /** The names of the flows that get another number. */
  readonly changed: ReadonlySet<string>;
  /** Those of them that this column doesn't show. */
  readonly others: readonly TriggeredFlow[];
  readonly error: string | null;
  readonly busy: boolean;
  readonly onReorder: (flows: TriggeredFlow[]) => void;
  readonly onNumber: (name: string, order: number | null) => void;
  readonly onCancel: () => void;
  readonly onSave: () => void;
}
/** "Edit Order": drag an automation, or type its number. A locked one has no handle and no box. */
export function EditList({ title, flows, changed, others, error, busy, onReorder, onNumber, onCancel, onSave }: EditListProps) {
  const [wrong, setWrong] = useState<ReadonlySet<string>>(new Set());
  const mark = (name: string, bad: boolean): void => setWrong((now) => (now.has(name) === bad ? now : new Set(bad ? [...now, name] : [...now].filter((n) => n !== name))));
  return (
    <>
      <p className="lb-weak fb-order-help">Drag the automations into their order, or type a Trigger Order from 1 to {LAST_ORDER.toLocaleString('en-US')}. Automations without a number run after 1,000, the oldest first.</p>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      <SortableList<TriggeredFlow> className="fb-order-list" label={title} items={flows} itemId={(f) => f.name} itemLabel={(f) => f.label} onReorder={onReorder}
        render={(f, drag) => <EditCard flow={f} drag={drag} moved={changed.has(f.name)} onNumber={(order) => onNumber(f.name, order)} onWrong={(bad) => mark(f.name, bad)} />} />
      {others.length ? <InlineAlert variant="info">This order also gives another number to {others.length === 1 ? 'an automation that isn\'t' : 'automations that aren\'t'} shown here: {others.map((f) => `${f.label} (${orderText(f.order)})`).join(', ')}.</InlineAlert> : null}
      <div className="lb-buttons fb-order-buttons"><Button disabled={busy} onClick={onCancel}>Cancel</Button><Button variant="brand" disabled={busy || changed.size === 0 || wrong.size > 0} onClick={onSave}>Update</Button></div>
    </>
  );
}

interface EditCardProps {
  readonly flow: TriggeredFlow;
  readonly drag: Draggable;
  readonly moved: boolean;
  readonly onNumber: (order: number | null) => void;
  readonly onWrong: (bad: boolean) => void;
}
function EditCard({ flow, drag, moved, onNumber, onWrong }: EditCardProps) {
  return (
    <li {...drag.itemProps} className={cx('fb-order-card', moved && 'fb-order-card_moved', drag.dragging && 'fb-order-card_dragging')}>
      {flow.locked !== null ? <LockedFlow flow={flow} /> : (
        <>
          <span {...drag.handleProps} className="fb-order-grip"><Icon name="utility:drag_and_drop" size="xx-small" /></span>
          <div><strong>{flow.label}</strong></div>
          <NumberBox label={`Trigger Order of ${flow.label}`} order={flow.order} onNumber={onNumber} onWrong={onWrong} />
        </>
      )}
    </li>
  );
}
const LockedFlow = ({ flow }: { readonly flow: TriggeredFlow }) => (
  <>
    <Icon name="utility:lock" size="xx-small" title={flow.locked ?? ''} />
    <div><strong>{flow.label}</strong><p className="lb-weak">{flow.locked} It can't be moved.</p></div>
    <span className="lb-weak">{orderText(flow.order)}</span>
  </>
);

/** Takes the number when the person leaves the box: a row that jumps with every digit can't be typed in. */
function NumberBox({ label, order, onNumber, onWrong }: { readonly label: string; readonly order: number | null; readonly onNumber: (order: number | null) => void; readonly onWrong: (bad: boolean) => void }) {
  const id = useId();
  const shown = order === null ? '' : String(order);
  const [typed, setTyped] = useState(shown);
  useEffect(() => { setTyped(shown); onWrong(false); }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const bad = readOrder(typed) === undefined;
  const take = (): void => { const next = readOrder(typed); if (next !== undefined && next !== order) onNumber(next); };
  return (
    <span className={cx('fb-order-number', bad && 'slds-has-error')}>
      <input className="slds-input" type="text" inputMode="numeric" aria-label={label} aria-invalid={bad} aria-describedby={bad ? id : undefined} placeholder="None" value={typed}
        onChange={(e) => { setTyped(e.target.value); onWrong(readOrder(e.target.value) === undefined); }} onBlur={take} onKeyDown={(e) => { if (e.key === 'Enter') take(); }} />
      {bad ? <span id={id} className="slds-form-element__help">From 1 to {LAST_ORDER.toLocaleString('en-US')}.</span> : null}
    </span>
  );
}
