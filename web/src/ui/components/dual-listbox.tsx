import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { cx } from '../core/cx';
import { TypedWord, isLetterKey, moveIndex, typeAhead } from '../core/keys';
import { ButtonIcon } from './buttons';
import { FormElement, useField, type FieldProps } from './form-element';
import type { Option } from './choice';

/** Moves the picked rows one place up or down as a block, keeping their order. */
export function shiftSelected(list: readonly string[], picked: readonly string[], by: 1 | -1): string[] {
  const out = [...list];
  const order = by === -1 ? out.map((_, i) => i) : out.map((_, i) => out.length - 1 - i);
  for (const i of order) {
    const j = i + by;
    if (j < 0 || j >= out.length || !picked.includes(out[i]!) || picked.includes(out[j]!)) continue;
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export interface DualListboxProps extends FieldProps {
  readonly options: readonly Option[];
  /** The chosen values, in order. */
  readonly value: readonly string[];
  readonly onChange: (value: string[]) => void;
  readonly availableLabel?: string;
  readonly selectedLabel?: string;
  /** Shows the up and down arrows at the right. Default on. */
  readonly reorder?: boolean;
  /** These cannot be taken out; they show a lock. */
  readonly requiredValues?: readonly string[];
  readonly max?: number;
  readonly rows?: number;
}

/** Two lists with arrows between them. Ctrl+arrow keys move rows. */
export function DualListbox({ options, value, onChange, availableLabel = 'Available', selectedLabel = 'Selected', reorder = true, requiredValues = [], max, rows = 8, ...p }: DualListboxProps) {
  const ids = useField(p);
  const [picked, setPicked] = useState<{ side: 'left' | 'right'; values: readonly string[] }>({ side: 'left', values: [] });
  /** Goes up when rows change lists; the first of them then takes the focus in its new list. */
  const [moved, setMoved] = useState(0);
  const byValue = new Map(options.map((o) => [o.value, o]));
  const left = options.filter((o) => !value.includes(o.value));
  const right = value.map((v) => byValue.get(v) ?? { value: v, label: v });
  const pick = (side: 'left' | 'right', values: readonly string[]): void => setPicked({ side, values });
  const add = (): void => {
    const room = max === undefined ? Infinity : max - value.length;
    const moving = left.map((o) => o.value).filter((v) => picked.side === 'left' && picked.values.includes(v)).slice(0, room);
    if (moving.length) { onChange([...value, ...moving]); pick('right', moving); setMoved((n) => n + 1); }
  };
  const remove = (): void => {
    const moving = value.filter((v) => picked.side === 'right' && picked.values.includes(v) && !requiredValues.includes(v));
    if (moving.length) { onChange(value.filter((v) => !moving.includes(v))); pick('left', moving); setMoved((n) => n + 1); }
  };
  const shift = (by: 1 | -1): void => { if (picked.side === 'right') onChange(shiftSelected(value, picked.values, by)); };
  const shared = { disabled: p.disabled, picked, moved, pick, rows, requiredValues };
  return (
    <FormElement {...p} ids={ids} kind="group">
      <div className="slds-dueling-list" id={ids.id}>
        <div className="slds-assistive-text" id={`${ids.id}-keys`}>Press Ctrl (Cmd on Mac) + Left Arrow or Ctrl + Right Arrow to move items between lists. Supports single character navigation.</div>
        <Column {...shared} side="left" title={availableLabel} options={left} describedBy={`${ids.id}-keys`} onMove={add} />
        <div className="slds-dueling-list__column">
          <ButtonIcon icon="utility:right" variant="container" label={`Move selection to ${selectedLabel}`} disabled={p.disabled || picked.side !== 'left' || picked.values.length === 0 || (max !== undefined && value.length >= max)} onClick={add} />
          <ButtonIcon icon="utility:left" variant="container" label={`Move selection to ${availableLabel}`} disabled={p.disabled || picked.side !== 'right' || picked.values.length === 0} onClick={remove} />
        </div>
        <Column {...shared} side="right" title={selectedLabel} options={right} describedBy={`${ids.id}-keys`} onMove={remove} onShift={reorder ? shift : undefined} />
        {reorder ? (
          <div className="slds-dueling-list__column">
            <ButtonIcon icon="utility:up" variant="container" label="Move selection up" disabled={p.disabled || picked.side !== 'right' || picked.values.length === 0} onClick={() => shift(-1)} />
            <ButtonIcon icon="utility:down" variant="container" label="Move selection down" disabled={p.disabled || picked.side !== 'right' || picked.values.length === 0} onClick={() => shift(1)} />
          </div>
        ) : null}
      </div>
    </FormElement>
  );
}

interface ColumnProps {
  readonly side: 'left' | 'right';
  readonly title: string;
  readonly options: readonly Option[];
  readonly picked: { side: 'left' | 'right'; values: readonly string[] };
  readonly moved: number;
  readonly pick: (side: 'left' | 'right', values: readonly string[]) => void;
  readonly onMove: () => void;
  readonly onShift?: (by: 1 | -1) => void;
  readonly disabled?: boolean;
  readonly rows: number;
  readonly requiredValues: readonly string[];
  readonly describedBy: string;
}

function Column({ side, title, options, picked, moved, pick, onMove, onShift, disabled, rows, requiredValues, describedBy }: ColumnProps) {
  const id = useId();
  const [at, setAt] = useState(0);
  const anchor = useRef(0);
  const refs = useRef<Array<HTMLDivElement | null>>([]);
  const word = useRef(new TypedWord());
  const mine = picked.side === side ? picked.values : [];
  const current = Math.min(at, Math.max(0, options.length - 1));
  const arrived = useRef(moved);
  useEffect(() => {
    const i = options.findIndex((o) => mine.includes(o.value));
    if (arrived.current === moved || (picked.side === side && i < 0)) return;
    arrived.current = moved;
    if (picked.side !== side) return;
    anchor.current = i;
    setAt(i);
    refs.current[i]?.focus();
  }, [moved, picked, side, options, mine]);
  const range = (a: number, b: number): string[] => options.slice(Math.min(a, b), Math.max(a, b) + 1).map((o) => o.value);
  const go = (i: number, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }, toggle = false): void => {
    setAt(i);
    const v = options[i]!.value;
    if (e.shiftKey) pick(side, range(anchor.current, i));
    else { anchor.current = i; pick(side, toggle ? (mine.includes(v) ? mine.filter((x) => x !== v) : [...mine, v]) : [v]); }
    refs.current[i]?.focus();
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (disabled || options.length === 0) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key === (side === 'left' ? 'ArrowRight' : 'ArrowLeft')) { e.preventDefault(); onMove(); return; }
    if (ctrl && onShift && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); onShift(e.key === 'ArrowUp' ? -1 : 1); return; }
    if (ctrl && e.key.toLowerCase() === 'a') { e.preventDefault(); pick(side, options.map((o) => o.value)); return; }
    if (e.key === ' ') { e.preventDefault(); go(current, { ...e, shiftKey: false, ctrlKey: true, metaKey: false }, true); return; }
    const step = moveIndex(e.key, current, options.length);
    const next = step ?? (isLetterKey(e) ? typeAhead(options.map((o) => o.label), word.current.add(e.key), current) : null);
    if (next === null) return;
    e.preventDefault();
    // Shift with an arrow picks a range; with a letter it only makes a capital.
    go(next, { shiftKey: step !== null && e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey });
  };
  return (
    <div className="slds-dueling-list__column slds-dueling-list__column_responsive">
      <span className="slds-form-element__label" id={id}>{title}</span>
      <div className={cx('slds-dueling-list__options', disabled && 'slds-is-disabled')} style={{ height: `${rows * 2.25}rem` }}>
        <ul className="slds-listbox slds-listbox_vertical" role="listbox" aria-multiselectable="true" aria-labelledby={id} aria-describedby={describedBy} aria-disabled={disabled} onKeyDown={onKeyDown}>
          {options.map((o, i) => (
            <li key={o.value} role="presentation" className="slds-listbox__item">
              <div
                ref={(el) => { refs.current[i] = el; }} role="option" aria-selected={mine.includes(o.value)} tabIndex={!disabled && i === current ? 0 : -1}
                className={cx('slds-listbox__option slds-listbox__option_plain slds-media slds-media_small slds-media_inline', mine.includes(o.value) && 'slds-is-selected')}
                onClick={(e) => { if (!disabled) go(i, e, e.ctrlKey || e.metaKey); }} onDoubleClick={() => { if (!disabled) onMove(); }}
              >
                <span className="slds-media__body"><span className="slds-truncate" title={o.label}>{o.label}{requiredValues.includes(o.value) ? <span className="slds-text-color_weak"> (required)</span> : null}</span></span>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
