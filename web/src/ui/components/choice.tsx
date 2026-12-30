import { useEffect, useId, useRef, type ReactNode } from 'react';
import { cx } from '../core/cx';
import { FormElement, useField, type FieldProps } from './form-element';
import { HelpText } from './tooltip';

export interface CheckboxProps extends Omit<FieldProps, 'hint'> {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  /** Some of the rows below it are ticked, not all. */
  readonly indeterminate?: boolean;
  /** "beside": the words after the box. "above": the label over it, as in record windows. */
  readonly labelPosition?: 'beside' | 'above';
  /** For Shift-click on a table's rows. */
  readonly onShiftClick?: () => void;
}

export function Checkbox({ checked, onChange, indeterminate = false, labelPosition = 'beside', onShiftClick, ...p }: CheckboxProps) {
  const ids = useField(p);
  const box = useRef<HTMLInputElement | null>(null);
  useEffect(() => { if (box.current) box.current.indeterminate = indeterminate; }, [indeterminate, checked]);
  const above = labelPosition === 'above' && !p.hideLabel;
  const words = <>{p.required && !above ? <abbr className="slds-required" title="required">* </abbr> : null}{p.label}</>;
  const control = (
    <span className="slds-checkbox">
      <input
        ref={box} type="checkbox" id={ids.id} checked={checked} disabled={p.disabled} aria-describedby={ids.describedBy} aria-invalid={ids.invalid}
        onChange={(e) => onChange(e.target.checked)} onClick={(e) => { if (e.shiftKey) onShiftClick?.(); }}
      />
      <label className="slds-checkbox__label" htmlFor={ids.id}>
        <span className="slds-checkbox_faux" />
        <span className={cx('slds-form-element__label', (p.hideLabel || above) && 'slds-assistive-text')}>{words}</span>
      </label>
    </span>
  );
  if (above) return <FormElement {...p} ids={ids}>{control}</FormElement>;
  return (
    <div className={cx('slds-form-element', p.error && 'slds-has-error', p.className)}>
      <div className="slds-form-element__control sf-inline-control">{control}{p.helpText ? <HelpText text={p.helpText} label={`Help ${p.label}`} /> : null}</div>
      {p.error ? <div className="slds-form-element__help" id={`${ids.id}-error`} role="alert">{p.error}</div> : null}
    </div>
  );
}

export interface CheckboxToggleProps extends Omit<FieldProps, 'hint' | 'error'> {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly onText?: string;
  readonly offText?: string;
  /** Leaves out the words under the switch. */
  readonly hideState?: boolean;
}

/** A switch. */
export function CheckboxToggle({ checked, onChange, onText = 'Active', offText = 'Inactive', hideState, label, hideLabel, helpText, disabled, required, id, className }: CheckboxToggleProps) {
  const own = useId();
  const real = id ?? own;
  return (
    <div className={cx('slds-form-element', className)}>
      <label className="slds-checkbox_toggle slds-grid" htmlFor={real}>
        <span className={cx('slds-form-element__label slds-m-bottom_none', hideLabel && 'slds-assistive-text')}>{required ? <abbr className="slds-required" title="required">* </abbr> : null}{label}</span>
        {helpText ? <HelpText text={helpText} label={`Help ${label}`} /> : null}
        <input type="checkbox" role="switch" id={real} checked={checked} disabled={disabled} aria-describedby={hideState ? undefined : `${real}-state`} onChange={(e) => onChange(e.target.checked)} />
        <span id={`${real}-state`} className="slds-checkbox_faux_container" aria-live="off">
          <span className="slds-checkbox_faux" />
          {hideState ? null : <><span className="slds-checkbox_on">{onText}</span><span className="slds-checkbox_off">{offText}</span></>}
        </span>
      </label>
    </div>
  );
}

export interface Option<V extends string = string> {
  readonly value: V;
  readonly label: string;
  readonly disabled?: boolean;
  readonly description?: ReactNode;
}

export interface RadioGroupProps<V extends string = string> extends FieldProps {
  readonly options: ReadonlyArray<Option<V>>;
  readonly value: V | null;
  readonly onChange: (value: V) => void;
  /** "button": joined buttons (Sun, Mon, ...). */
  readonly look?: 'radio' | 'button';
}

/** One choice out of a few. Arrow keys move between the choices, as the browser does. */
export function RadioGroup<V extends string = string>({ options, value, onChange, look = 'radio', ...p }: RadioGroupProps<V>) {
  const ids = useField(p);
  const name = useId();
  const input = (o: Option<V>, i: number) => (
    <input type="radio" id={`${ids.id}-${i}`} name={name} value={o.value} checked={value === o.value} disabled={p.disabled || o.disabled} aria-describedby={ids.describedBy} onChange={() => onChange(o.value)} />
  );
  return (
    <FormElement {...p} ids={ids} kind="group">
      {look === 'button' ? (
        <div className="slds-radio_button-group sf-radio-buttons">
          {options.map((o, i) => (
            <span key={o.value} className="slds-button slds-radio_button">{input(o, i)}<label className="slds-radio_button__label" htmlFor={`${ids.id}-${i}`}><span className="slds-radio_faux">{o.label}</span></label></span>
          ))}
        </div>
      ) : options.map((o, i) => (
        <span key={o.value} className="slds-radio">
          {input(o, i)}
          <label className="slds-radio__label" htmlFor={`${ids.id}-${i}`}>
            <span className="slds-radio_faux" />
            <span className="slds-form-element__label">{o.label}{o.description ? <span className="sf-choice-note">{o.description}</span> : null}</span>
          </label>
        </span>
      ))}
    </FormElement>
  );
}

export interface CheckboxGroupProps extends FieldProps {
  readonly options: readonly Option[];
  readonly value: readonly string[];
  readonly onChange: (value: string[]) => void;
  /** "button": joined buttons, as the days of a schedule. */
  readonly look?: 'checkbox' | 'button';
}

export function CheckboxGroup({ options, value, onChange, look = 'checkbox', ...p }: CheckboxGroupProps) {
  const ids = useField(p);
  const flip = (v: string, on: boolean): void => onChange(options.map((o) => o.value).filter((o) => (o === v ? on : value.includes(o))));
  return (
    <FormElement {...p} ids={ids} kind="group">
      <div className={look === 'button' ? 'slds-checkbox_button-group sf-radio-buttons' : undefined}>
        {options.map((o, i) => (look === 'button' ? (
          <span key={o.value} className="slds-button slds-checkbox_button">
            <input type="checkbox" id={`${ids.id}-${i}`} checked={value.includes(o.value)} disabled={p.disabled || o.disabled} onChange={(e) => flip(o.value, e.target.checked)} />
            <label className="slds-checkbox_button__label" htmlFor={`${ids.id}-${i}`}><span className="slds-checkbox_faux">{o.label}</span></label>
          </span>
        ) : <Checkbox key={o.value} label={o.label} checked={value.includes(o.value)} disabled={p.disabled || o.disabled} onChange={(on) => flip(o.value, on)} />))}
      </div>
    </FormElement>
  );
}
