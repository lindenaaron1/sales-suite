import { useMemo, useRef, useState } from 'react';
import { cx } from '../core/cx';
import { TypedWord, isLetterKey, typeAhead } from '../core/keys';
import { Icon } from '../icons/Icon';
import { FormElement, useField, type FieldProps } from './form-element';
import { Listbox, optionId, useListbox, type ListOption } from './listbox';

export type { ListOption } from './listbox';

interface Shared extends FieldProps {
  readonly options: readonly ListOption[];
  readonly placeholder?: string;
  /** The person can type to narrow the list. */
  readonly searchable?: boolean;
  readonly readOnly?: boolean;
  readonly autoFocus?: boolean;
  readonly onBlur?: () => void;
}
export interface SingleComboboxProps extends Shared {
  readonly multiple?: false;
  readonly value: string | null;
  readonly onChange: (value: string | null) => void;
  /** Adds "--None--", or these words, at the top, which clears the value. */
  readonly noneOption?: boolean | string;
}
export interface MultiComboboxProps extends Shared {
  readonly multiple: true;
  readonly value: readonly string[];
  readonly onChange: (value: string[]) => void;
  /** Also shows the chosen rows as pills under the box. */
  readonly pills?: boolean;
}
export type ComboboxProps = SingleComboboxProps | MultiComboboxProps;

const NONE = '';

/** What a closed box says. */
export function comboText(options: readonly ListOption[], chosen: readonly string[], multiple: boolean): string {
  const labels = chosen.map((v) => options.find((o) => o.value === v)?.label ?? v);
  if (!multiple || labels.length <= 1) return labels[0] ?? '';
  return `${labels.length} options selected`;
}

/** A picklist: one or several values, with or without typing. */
export function Combobox(props: ComboboxProps) {
  const { options, placeholder, searchable, multiple, value, readOnly, autoFocus, onBlur, ...p } = props;
  const ids = useField(p);
  const listId = `${ids.id}-list`;
  const box = useRef<HTMLDivElement | null>(null);
  const [typed, setTyped] = useState('');
  const word = useRef(new TypedWord());
  const none = !props.multiple && props.noneOption;
  const all = useMemo(() => (none ? [{ value: NONE, label: none === true ? '--None--' : none }, ...options] : options), [none, options]);
  const shown = useMemo(() => {
    const t = typed.trim().toLowerCase();
    return searchable && t ? all.filter((o) => o.label.toLowerCase().includes(t)) : all;
  }, [all, typed, searchable]);
  const chosen: readonly string[] = props.multiple ? props.value : props.value ? [props.value] : [];
  const choose = (o: ListOption): void => {
    if (props.multiple) {
      props.onChange(chosen.includes(o.value) ? chosen.filter((v) => v !== o.value) : options.map((x) => x.value).filter((v) => v === o.value || chosen.includes(v)));
      return;
    }
    props.onChange(o.value === NONE ? null : o.value);
    list.hide();
  };
  const list = useListbox(shown, { onChoose: choose, onClose: () => setTyped(''), startAt: (o) => o.findIndex((x) => chosen.includes(x.value)) });
  const text = comboText(options, chosen, Boolean(multiple));
  const locked = p.disabled || readOnly;
  return (
    <FormElement {...p} ids={ids}>
      <div ref={box} className={cx('slds-combobox_container')}>
        <div className={cx('slds-combobox slds-dropdown-trigger slds-dropdown-trigger_click', list.open && 'slds-is-open')}>
          <div className="slds-combobox__form-element slds-input-has-icon slds-input-has-icon_right" role="none">
            <input
              id={ids.id} type="text" role="combobox" aria-haspopup="listbox" aria-expanded={list.open} aria-controls={list.open ? listId : undefined} aria-autocomplete={searchable ? 'list' : 'none'}
              aria-activedescendant={list.open && list.active >= 0 ? optionId(listId, list.active) : undefined} aria-describedby={ids.describedBy} aria-invalid={ids.invalid} aria-required={p.required}
              className={cx('slds-input slds-combobox__input', chosen.length > 0 && 'slds-combobox__input-value', !searchable && 'sf-pick')} autoComplete="off" readOnly={!searchable || readOnly} disabled={p.disabled}
              placeholder={list.open && text ? text : (placeholder ?? (multiple || searchable ? 'Select an Option' : '--None--'))} value={searchable && list.open ? typed : text} autoFocus={autoFocus} title={text || undefined}
              onChange={(e) => { setTyped(e.target.value); list.show(); list.setActive(0); }}
              onClick={() => { if (!locked) { if (list.open && !searchable) list.hide(); else list.show(); } }}
              onBlur={() => { list.hide(); onBlur?.(); }}
              onKeyDown={(e) => {
                if (locked || list.onKey(e)) return;
                const inWord = e.key === ' ' && word.current.typing();
                if (e.key === 'Enter' || (e.key === ' ' && !searchable && !inWord)) {
                  e.preventDefault();
                  if (!list.open) list.show();
                  else if (shown[list.active]) choose(shown[list.active]!);
                } else if (!searchable && (inWord || isLetterKey(e))) {
                  e.preventDefault();
                  const at = typeAhead(shown.map((o) => o.label), word.current.add(e.key), list.open ? list.active : shown.findIndex((o) => chosen.includes(o.value)));
                  list.show();
                  if (at !== null) list.setActive(at);
                }
              }}
            />
            <Icon name={searchable ? 'utility:search' : 'utility:down'} size={searchable ? 'x-small' : 'xx-small'} className="slds-input__icon slds-input__icon_right" />
          </div>
        </div>
      </div>
      <Listbox id={listId} label={p.label} open={list.open} anchor={box} options={shown} active={list.active} selected={chosen.length || !none ? chosen : [NONE]} multiple={multiple} onHover={list.setActive} onChoose={choose} onClose={list.hide} markText={searchable ? typed : undefined} />
      {props.multiple && props.pills && chosen.length > 0 ? (
        <PillRow label={`Selected ${p.label}`} items={chosen.map((v) => ({ id: v, label: options.find((o) => o.value === v)?.label ?? v }))} onRemove={locked ? undefined : (id) => props.onChange(chosen.filter((v) => v !== id))} />
      ) : null}
    </FormElement>
  );
}

export interface PillRowProps {
  readonly label: string;
  readonly items: ReadonlyArray<{ readonly id: string; readonly label: string; readonly icon?: ListOption['icon'] }>;
  readonly onRemove?: (id: string) => void;
}

/** Chosen things as pills with an X. */
export function PillRow({ label, items, onRemove }: PillRowProps) {
  return (
    <ul className="slds-listbox slds-listbox_horizontal sf-pills" aria-label={label}>
      {items.map((i) => (
        <li key={i.id} className="slds-listbox-item">
          <span className="slds-pill">
            {i.icon ? <Icon name={i.icon} size="x-small" className="slds-pill__icon_container" /> : null}
            <span className="slds-pill__label" title={i.label}>{i.label}</span>
            {onRemove ? <button type="button" className="slds-button slds-button_icon slds-pill__remove" title="Remove" onClick={() => onRemove(i.id)}><Icon name="utility:close" size="x-small" /><span className="slds-assistive-text">Remove {i.label}</span></button> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}
