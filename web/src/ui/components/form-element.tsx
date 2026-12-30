import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useArea } from '../core/area';
import { cx } from '../core/cx';
import type { IconName } from '../icons/Icon';
import { ButtonIcon } from './buttons';
import { HelpText } from './tooltip';

/** Tells a form why the text in a box is no value, so that it can refuse to save; null once it is one, and when the box goes. */
export function useProblem(problem: string | null, tell: ((problem: string | null) => void) | undefined): void {
  const latest = useRef(tell);
  latest.current = tell;
  useEffect(() => {
    if (!problem) return undefined;
    latest.current?.(problem);
    return () => latest.current?.(null);
  }, [problem]);
}

/** What every labelled control accepts. */
export interface FieldProps {
  readonly label: string;
  /** Keeps the label for screen readers only. */
  readonly hideLabel?: boolean;
  readonly required?: boolean;
  /** The text of the (i) after the label. */
  readonly helpText?: string;
  /** Turns the control red and shows this under it. */
  readonly error?: string | null;
  /** A small grey line under the control. */
  readonly hint?: ReactNode;
  readonly disabled?: boolean;
  readonly id?: string;
  readonly className?: string;
}

export interface FieldIds { readonly id: string; readonly describedBy: string | undefined; readonly invalid: true | undefined }

export function useField({ id, error, hint }: Pick<FieldProps, 'id' | 'error' | 'hint'>): FieldIds {
  const own = useId();
  const real = id ?? own;
  return { id: real, describedBy: error ? `${real}-error` : hint ? `${real}-hint` : undefined, invalid: error ? true : undefined };
}

interface FormElementProps extends FieldProps {
  readonly ids: FieldIds;
  /** "group": a set of controls under one legend (radio buttons, date and time). */
  readonly kind?: 'field' | 'group';
  readonly children: ReactNode;
}

/** Label, required star, help, control, error: the frame around every control. */
export function FormElement({ label, hideLabel, required, helpText, error, hint, ids, kind = 'field', className, children }: FormElementProps) {
  const { density } = useArea();
  const star = required ? <abbr className="slds-required" title="required">* </abbr> : null;
  const labelClass = cx('slds-form-element__label', hideLabel && 'slds-assistive-text');
  const Frame = kind === 'group' ? 'fieldset' : 'div';
  return (
    <Frame className={cx('slds-form-element', density === 'compact' && !hideLabel && 'slds-form-element_horizontal', error && 'slds-has-error', className)}>
      {kind === 'group'
        ? <legend className={cx(labelClass, 'slds-form-element__legend')} id={`${ids.id}-label`}>{star}{label}</legend>
        : <label className={labelClass} htmlFor={ids.id} id={`${ids.id}-label`}>{star}{label}</label>}
      {helpText && !hideLabel ? <HelpText text={helpText} label={`Help ${label}`} /> : null}
      <div className="slds-form-element__control">{children}</div>
      {error ? <div className="slds-form-element__help" id={`${ids.id}-error`} role="alert">{error}</div>
        : hint ? <div className="sf-hint" id={`${ids.id}-hint`}>{hint}</div> : null}
    </Frame>
  );
}

export interface RecordFieldProps {
  readonly label: string;
  readonly helpText?: string;
  readonly children: ReactNode;
  /** Shows the pencil; a double click on the value also starts editing. */
  readonly onEdit?: () => void;
  /** Another button in the pencil's place. */
  readonly button?: { readonly icon: IconName; readonly label: string; readonly onClick: () => void };
  /** The field was changed and not saved yet: yellow background. */
  readonly changed?: boolean;
}

/** One label and value of a record page, with the thin line under it and the pencil at the right end. */
export function RecordField({ label, helpText, children, onEdit, button, changed }: RecordFieldProps) {
  const { density } = useArea();
  return (
    <div className={cx('slds-form-element slds-form-element_readonly slds-hint-parent sf-record-field', density === 'compact' ? 'slds-form-element_horizontal' : 'slds-form-element_stacked', changed && 'sf-changed', onEdit && 'slds-form-element_edit')}>
      <span className="slds-form-element__label">{label}</span>
      {helpText ? <HelpText text={helpText} label={`Help ${label}`} /> : null}
      <div className="slds-form-element__control" onDoubleClick={onEdit}>
        <div className="slds-form-element__static">{children}</div>
        {onEdit ? <ButtonIcon icon="utility:edit" label={`Edit ${label}`} size="small" className="slds-button_reset sf-pencil" onClick={onEdit} /> : null}
        {button ? <ButtonIcon icon={button.icon} label={button.label} size="small" className="slds-button_reset sf-field-button" onClick={button.onClick} /> : null}
      </div>
    </div>
  );
}
