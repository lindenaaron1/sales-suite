import { useMemo, useRef } from 'react';
import { cx } from '../core/cx';
import { Icon } from '../icons/Icon';
import { FormElement, useField, type FieldProps } from './form-element';
import { Listbox, optionId, useListbox, type ListOption } from './listbox';

export interface TextComboboxProps extends FieldProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** The usual words. Any other text can be typed too. */
  readonly suggestions: readonly string[];
  readonly maxLength?: number;
  readonly placeholder?: string;
}

/** The usual words that fit what stands in the box; all of them while it is empty, or holds one of them. */
export function fittingWords(suggestions: readonly string[], text: string): readonly string[] {
  const typed = text.trim().toLowerCase();
  return !typed || suggestions.some((s) => s.toLowerCase() === typed) ? suggestions : suggestions.filter((s) => s.toLowerCase().includes(typed));
}

/** A box for any text that offers the usual words while the person types (the Subject of a task). */
export function TextCombobox({ value, onChange, suggestions, maxLength, placeholder, ...p }: TextComboboxProps) {
  const ids = useField(p);
  const listId = `${ids.id}-list`;
  const box = useRef<HTMLDivElement | null>(null);
  const options = useMemo(() => fittingWords(suggestions, value).map((s): ListOption => ({ value: s, label: s })), [suggestions, value]);
  const list = useListbox(options, { onChoose: (o) => { onChange(o.value); list.hide(); } });
  const open = list.open && options.length > 0;
  return (
    <FormElement {...p} ids={ids}>
      <div ref={box} className="slds-combobox_container">
        <div className={cx('slds-combobox slds-dropdown-trigger slds-dropdown-trigger_click', open && 'slds-is-open')}>
          <div className="slds-combobox__form-element slds-input-has-icon slds-input-has-icon_right" role="none">
            <input
              id={ids.id} type="text" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} aria-autocomplete="list"
              aria-activedescendant={open && list.active >= 0 ? optionId(listId, list.active) : undefined} aria-describedby={ids.describedBy} aria-invalid={ids.invalid} aria-required={p.required}
              className="slds-input slds-combobox__input" autoComplete="off" disabled={p.disabled} maxLength={maxLength} placeholder={placeholder} value={value}
              onChange={(e) => { onChange(e.target.value); list.setActive(-1); list.show(); }}
              onClick={() => list.show()}
              onBlur={() => list.hide()}
              onKeyDown={(e) => { if (!p.disabled) list.onKey(e); }}
            />
            <Icon name="utility:search" size="x-small" className="slds-input__icon slds-input__icon_right" />
          </div>
        </div>
      </div>
      <Listbox id={listId} label={p.label} open={open} anchor={box} options={options} active={list.active} selected={[value]} onHover={list.setActive} onChoose={(o) => { onChange(o.value); list.hide(); }} onClose={list.hide} markText={value} />
    </FormElement>
  );
}
