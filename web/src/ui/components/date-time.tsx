import { useMemo, useRef, useState } from 'react';
import { Portal, useArea } from '../core/area';
import { cx } from '../core/cx';
import { useDismiss, useFloat } from '../core/overlay';
import { dateProblem, formatClock, formatDateInput, formatTime, momentAt, parseDate, parseIsoDate, parseIsoTime, parseTime, toIsoDate, toIsoTime, todayIn, wallClock } from '../format';
import { ButtonIcon } from './buttons';
import { Calendar } from './calendar';
import { FormElement, useField, useProblem, type FieldProps } from './form-element';
import { Listbox, optionId, useListbox } from './listbox';
import { Icon } from '../icons/Icon';

export interface DatePickerProps extends FieldProps {
  /** "2026-12-31" or null. */
  readonly value: string | null;
  readonly onChange: (value: string | null) => void;
  readonly min?: string;
  readonly max?: string;
  readonly placeholder?: string;
  readonly onBlur?: () => void;
  readonly autoFocus?: boolean;
  /** Why the text in the box is no value, so that a form can refuse to save; null once it is one, and when the box goes. */
  readonly onProblem?: (problem: string | null) => void;
}

export const TIME_PROBLEM = 'Enter a time like 2:30 PM.';

/** A date box with a calendar. Shows "Dec 31, 2026"; also accepts 12/31/2026, 12/31 and "today". */
export function DatePicker({ value, onChange, min, max, placeholder, onBlur, autoFocus, onProblem, ...p }: DatePickerProps) {
  const { timeZone } = useArea();
  const [typed, setTyped] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const [open, setOpen] = useState<false | 'mouse' | 'keys'>(false);
  const box = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const float = useFloat(open !== false, box, {});
  const close = (back: boolean): void => { setOpen(false); if (back) input.current?.focus(); };
  useDismiss(open !== false, () => close(true), [float.ref, box]);
  const error = p.error ?? wrong;
  useProblem(wrong, onProblem);
  const ids = useField({ ...p, error });
  const settle = (): void => {
    if (typed === null) return;
    const d = parseDate(typed, todayIn(timeZone));
    setWrong(dateProblem(typed, todayIn(timeZone)));
    if (d === undefined) return;
    setTyped(null);
    if (d !== value) onChange(d);
  };
  return (
    <FormElement {...p} error={error} ids={ids}>
      <div ref={box} className={cx('slds-dropdown-trigger slds-dropdown-trigger_click slds-input-has-icon slds-input-has-icon_right sf-date-box', open && 'slds-is-open')}>
        <input
          ref={input} id={ids.id} type="text" className="slds-input" autoComplete="off" placeholder={placeholder} disabled={p.disabled} required={p.required} autoFocus={autoFocus}
          aria-describedby={ids.describedBy} aria-invalid={ids.invalid} aria-haspopup="dialog" value={typed ?? formatDateInput(value)}
          onChange={(e) => { setTyped(e.target.value); setWrong(null); }} onClick={() => setOpen(open || 'mouse')}
          onBlur={(e) => { settle(); if (!float.ref.current?.contains(e.relatedTarget)) onBlur?.(); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); settle(); setOpen('keys'); }
            else if (e.key === 'Enter') { settle(); setOpen(false); }
            else if (e.key === 'Tab') setOpen(false);
          }}
        />
        <ButtonIcon icon="utility:event" label={`Select a date for ${p.label}`} className="slds-input__icon slds-input__icon_right" disabled={p.disabled} onClick={() => (open ? close(false) : setOpen('keys'))} />
      </div>
      {open ? (
        <Portal>
          <div ref={float.ref} style={float.style} className="slds-dropdown sf-floating sf-calendar" role="dialog" aria-label={p.label} onMouseDown={(e) => { if (!(e.target instanceof HTMLSelectElement)) e.preventDefault(); }}>
            <Calendar key={String(value)} value={value} min={min} max={max} takeFocus={open === 'keys'} onPick={(iso) => { setTyped(null); setWrong(null); if (iso !== value) onChange(iso); close(true); }} />
          </div>
        </Portal>
      ) : null}
    </FormElement>
  );
}

export interface TimePickerProps extends FieldProps {
  /** "14:30" or null. */
  readonly value: string | null;
  readonly onChange: (value: string | null) => void;
  /** Minutes between the rows of the list. Normally 15. */
  readonly step?: number;
  readonly placeholder?: string;
  readonly onBlur?: () => void;
  /** Why the text in the box is no value, so that a form can refuse to save; null once it is one, and when the box goes. */
  readonly onProblem?: (problem: string | null) => void;
}

export function timeRows(step: number): { value: string; label: string }[] {
  return Array.from({ length: Math.ceil(1440 / step) }, (_, i) => {
    const t = { h: Math.floor((i * step) / 60), min: (i * step) % 60 };
    return { value: toIsoTime(t), label: formatClock(t) };
  });
}

/** A time box with a list of times; any minute can be typed ("2:37 PM", "2p", "14:30"). */
export function TimePicker({ value, onChange, step = 15, placeholder, onBlur, onProblem, ...p }: TimePickerProps) {
  const [typed, setTyped] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const rows = useMemo(() => timeRows(step), [step]);
  const problem = wrong ? TIME_PROBLEM : null;
  const error = p.error ?? problem;
  useProblem(problem, onProblem);
  const ids = useField({ ...p, error });
  const listId = `${ids.id}-list`;
  const now = value ? value.slice(0, 5) : null;
  const nearest = (): number => {
    const t = parseIsoTime(now) ?? { h: 8, min: 0 };
    return Math.min(rows.length - 1, Math.floor((t.h * 60 + t.min) / step));
  };
  const settle = (): void => {
    if (typed === null) return;
    const t = parseTime(typed);
    setWrong(t === undefined);
    if (t === undefined) return;
    setTyped(null);
    if (t !== now) onChange(t);
  };
  const list = useListbox(rows, { onChoose: (o) => { setTyped(null); setWrong(false); onChange(o.value); list.hide(); }, startAt: nearest });
  return (
    <FormElement {...p} error={error} ids={ids}>
      <div ref={box} className={cx('slds-combobox slds-dropdown-trigger slds-dropdown-trigger_click slds-input-has-icon slds-input-has-icon_right', list.open && 'slds-is-open')}>
        <input
          id={ids.id} type="text" role="combobox" className="slds-input slds-combobox__input" autoComplete="off" placeholder={placeholder} disabled={p.disabled} aria-required={p.required} aria-haspopup="listbox"
          aria-expanded={list.open} aria-controls={list.open ? listId : undefined} aria-autocomplete="none" aria-activedescendant={list.open && list.active >= 0 ? optionId(listId, list.active) : undefined}
          aria-describedby={ids.describedBy} aria-invalid={ids.invalid} value={typed ?? formatTime(now)}
          onChange={(e) => { setTyped(e.target.value); setWrong(false); list.hide(); }} onClick={list.show} onBlur={() => { list.hide(); settle(); onBlur?.(); }}
          onKeyDown={(e) => { if (!list.onKey(e) && e.key === 'Enter') settle(); }}
        />
        <Icon name="utility:clock" size="x-small" className="slds-input__icon slds-input__icon_right" />
      </div>
      <Listbox id={listId} label={p.label} open={list.open} anchor={box} options={rows} active={list.active} selected={now ? [now] : []} onHover={list.setActive} onClose={list.hide}
        onChoose={(o) => { setTyped(null); setWrong(false); onChange(o.value); list.hide(); }} />
    </FormElement>
  );
}

export interface DateTimeInputProps extends FieldProps {
  /** A moment ("2026-12-31T20:30:00.000Z") or null; shown and typed in the person's time zone. */
  readonly value: string | null;
  readonly onChange: (value: string | null) => void;
  readonly min?: string;
  readonly max?: string;
  /** Another time zone than the person's. */
  readonly timeZone?: string;
  /** Why the text in the box is no value, so that a form can refuse to save; null once it is one, and when the box goes. */
  readonly onProblem?: (problem: string | null) => void;
}

/** Date and time side by side under one label. A date without a time gets 12:00 PM. */
export function DateTimeInput({ value, onChange, min, max, timeZone, onProblem, ...p }: DateTimeInputProps) {
  const [wrong, setWrong] = useState<{ readonly date: string | null; readonly time: string | null }>({ date: null, time: null });
  useProblem(wrong.date ?? wrong.time, onProblem);
  const area = useArea();
  const zone = timeZone ?? area.timeZone;
  const ids = useField(p);
  const wall = wallClock(value, zone);
  const date = wall ? toIsoDate(wall.date) : null;
  const time = wall ? toIsoTime(wall.time) : null;
  // A time chosen before its date waits here: there is no moment yet.
  const [waiting, setWaiting] = useState<string | null>(null);
  const send = (d: string | null, t: string | null): void => {
    const ymd = parseIsoDate(d);
    if (!ymd) { setWaiting(t); if (value !== null) onChange(null); return; }
    setWaiting(null);
    onChange(momentAt({ date: ymd, time: parseIsoTime(t) ?? { h: 12, min: 0 } }, zone));
  };
  return (
    <FormElement {...p} ids={ids} kind="group">
      <div className="slds-form_compound sf-date-time">
        <DatePicker label="Date" value={date} onChange={(d) => send(d, time ?? waiting)} min={min} max={max} disabled={p.disabled} required={p.required} onProblem={(date) => setWrong((w) => ({ ...w, date }))} />
        <TimePicker label="Time" value={time ?? waiting} onChange={(t) => send(date, t)} disabled={p.disabled} required={p.required} onProblem={(time) => setWrong((w) => ({ ...w, time }))} />
      </div>
    </FormElement>
  );
}
