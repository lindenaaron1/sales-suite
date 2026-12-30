import { forwardRef, useEffect, useLayoutEffect, useRef, useState, type FocusEventHandler, type HTMLInputTypeAttribute, type KeyboardEventHandler, type ReactNode } from 'react';
import { useArea } from '../core/area';
import { cx } from '../core/cx';
import { formatCurrency, formatNumber, formatPercent, formatPhone, isEmail, numberProblem, parseNumber, webHref } from '../format';
import { Icon, type IconName } from '../icons/Icon';
import { ButtonIcon } from './buttons';
import { FormElement, useField, useProblem, type FieldProps } from './form-element';
import { Tooltip } from './tooltip';

interface TextBoxProps extends FieldProps {
  readonly placeholder?: string;
  readonly readOnly?: boolean;
  readonly maxLength?: number;
  readonly autoFocus?: boolean;
  readonly name?: string;
  readonly icon?: IconName;
  readonly onBlur?: () => void;
  readonly onKeyDown?: KeyboardEventHandler<HTMLInputElement>;
}

export interface TextInputProps extends TextBoxProps {
  readonly type?: 'text' | 'phone' | 'email' | 'url' | 'password';
  /** The keyboard of a phone or tablet, for a plain text box that takes a number as it is typed. */
  readonly inputMode?: 'tel';
  readonly value: string;
  readonly onChange: (value: string) => void;
}
export interface NumberInputProps extends TextBoxProps {
  readonly type: 'number' | 'currency' | 'percent';
  readonly value: number | null;
  readonly onChange: (value: number | null) => void;
  /** Decimal places shown, and the most it takes; null for as many as are typed. Without it: 0 for a number, 2 for money and percent. */
  readonly scale?: number | null;
  readonly min?: number;
  readonly max?: number;
  /** Why the text in the box is no value, so that a form can refuse to save; null once it is one, and when the box goes. */
  readonly onProblem?: (problem: string | null) => void;
}
export type InputProps = TextInputProps | NumberInputProps;


/** A one-line box. Phone numbers are put in the usual form and wrong entries are named when the person leaves it. */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(props, ref) {
  return isNumber(props) ? <NumberBox {...props} inputRef={ref} /> : <TextBox {...props} inputRef={ref} />;
});
const isNumber = (p: InputProps): p is NumberInputProps => p.type === 'number' || p.type === 'currency' || p.type === 'percent';

/** What to say about a wrong e-mail or web address; null when it is right or empty. */
export function textProblem(type: TextInputProps['type'], value: string): string | null {
  if (value.trim() === '') return null;
  if (type === 'email' && !isEmail(value)) return 'You have entered an invalid format.';
  if (type === 'url' && webHref(value) === null) return 'You have entered an invalid format.';
  return null;
}

type Reffed<T> = T & { readonly inputRef: React.ForwardedRef<HTMLInputElement> };

function TextBox({ type = 'text', value, onChange, inputRef, onBlur, ...p }: Reffed<TextInputProps>) {
  const [own, setOwn] = useState<string | null>(null);
  const error = p.error ?? own;
  const ids = useField({ ...p, error });
  return (
    <FormElement {...p} error={error} ids={ids}>
      <Box {...p} ids={ids} inputRef={inputRef} type={type === 'phone' ? 'tel' : type} value={value}
        onChange={(v) => { setOwn(null); onChange(v); }}
        onBlur={() => {
          if (type === 'phone' && formatPhone(value) !== value) onChange(formatPhone(value));
          setOwn(textProblem(type, value));
          onBlur?.();
        }} />
    </FormElement>
  );
}

function NumberBox({ type, value, onChange, scale = type === 'number' ? 0 : 2, min, max, onProblem, inputRef, onBlur, ...p }: Reffed<NumberInputProps>) {
  const { currency } = useArea();
  // While the person types, the box shows their own text; otherwise the value in the usual form.
  const [typed, setTyped] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const last = useRef(value);
  useEffect(() => { if (value !== last.current) { last.current = value; if (!focused) setTyped(null); } }, [value, focused]);
  // Swapping "$1,500" for "1500" on focus drops the selection, and what is typed next would join the old number.
  // A click still puts the cursor where the person clicked: the browser does that after the focus.
  const box = useRef<HTMLInputElement | null>(null);
  useLayoutEffect(() => { if (focused) box.current?.select(); }, [focused]);
  // What the box held when the person came to it: half of an unreadable text ("12" of "12abc") must not stay behind as the value.
  const before = useRef(value);
  /** A text that can't be the value. The same number as before may stay, also when it has more decimals than the field shows. */
  const wrongIn = (text: string): string | null => (parseNumber(text, type, currency) === before.current ? null : numberProblem(text, type, scale, currency));
  const unread = typed === null ? null : wrongIn(typed);
  const parsed = typed === null ? value : unread ? undefined : parseNumber(typed, type, currency);
  const problem = parsed === undefined ? unread
    : parsed !== null && min !== undefined && parsed < min ? `The number is too low. The minimum is ${formatNumber(min)}.`
    : parsed !== null && max !== undefined && parsed > max ? `The number is too high. The maximum is ${formatNumber(max)}.` : null;
  useProblem(problem, onProblem);
  const error = p.error ?? (focused ? null : problem);
  const ids = useField({ ...p, error });
  const shown = type === 'currency' ? formatCurrency(value, scale ?? 2, currency) : type === 'percent' ? formatPercent(value, scale ?? 2) : formatNumber(value, scale ?? undefined);
  const plain = value === null ? '' : String(value);
  return (
    <FormElement {...p} error={error} ids={ids}>
      <Box {...p} ids={ids} inputRef={inputRef} type="text" inputMode="decimal" value={typed ?? (focused ? plain : shown)}
        onFocus={(e) => { box.current = e.currentTarget; if (parsed !== undefined) before.current = value; setFocused(true); }}
        onChange={(v) => {
          setTyped(v);
          last.current = wrongIn(v) ? before.current : parseNumber(v, type, currency) ?? null;
          onChange(last.current);
        }}
        onBlur={() => {
          setFocused(false);
          if (parsed !== undefined) setTyped(null);
          onBlur?.();
        }} />
    </FormElement>
  );
}

interface BoxProps extends Omit<TextBoxProps, keyof FieldProps> {
  readonly ids: { id: string; describedBy: string | undefined; invalid: true | undefined };
  readonly inputRef: React.ForwardedRef<HTMLInputElement>;
  readonly type: HTMLInputTypeAttribute;
  readonly inputMode?: 'decimal' | 'tel';
  readonly value: string;
  readonly onChange: (v: string) => void;
  readonly onFocus?: FocusEventHandler<HTMLInputElement>;
  readonly required?: boolean;
  readonly disabled?: boolean;
}

function Box({ ids, inputRef, icon, value, onChange, type, inputMode, onFocus, onBlur, onKeyDown, required, disabled, readOnly, placeholder, maxLength, name, autoFocus }: BoxProps) {
  const box = (
    <input
      ref={inputRef} id={ids.id} className="slds-input" type={type} inputMode={inputMode} value={value} name={name} placeholder={placeholder} maxLength={maxLength}
      required={required} disabled={disabled} readOnly={readOnly} aria-describedby={ids.describedBy} aria-invalid={ids.invalid} autoComplete="off"
      data-autofocus={autoFocus || undefined} autoFocus={autoFocus}
      onChange={(e) => onChange(e.target.value)} onFocus={onFocus} onBlur={onBlur} onKeyDown={onKeyDown}
    />
  );
  return icon ? <div className="slds-input-has-icon slds-input-has-icon_left"><Icon name={icon} size="x-small" className="slds-input__icon slds-input__icon_left" />{box}</div> : box;
}

export interface SearchInputProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Enter pressed. */
  readonly onSearch?: (value: string) => void;
  readonly placeholder?: string;
  readonly loading?: boolean;
  readonly className?: string;
  readonly onKeyDown?: KeyboardEventHandler<HTMLInputElement>;
  readonly autoFocus?: boolean;
  /** Shown under the box while it is hovered or has the focus. */
  readonly tip?: string;
}

/** A search box with the magnifier and a clear button ("Search this list..."). */
export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(function SearchInput({ label, value, onChange, onSearch, placeholder, loading, className, onKeyDown, autoFocus, tip }, ref) {
  return (
    <div className={cx('slds-form-element', className)}>
      <div className={cx('slds-form-element__control slds-input-has-icon', value ? 'slds-input-has-icon_left-right' : 'slds-input-has-icon_left')}>
        <Icon name="utility:search" size="x-small" className="slds-input__icon slds-input__icon_left" />
        <Tooltip side="bottom" content={tip}>
          <input
            ref={ref} type="search" className="slds-input" aria-label={label} placeholder={placeholder} value={value} autoComplete="off" autoFocus={autoFocus}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => { onKeyDown?.(e); if (!e.defaultPrevented && e.key === 'Enter') onSearch?.(value); }}
          />
        </Tooltip>
        {loading ? <span className="sf-input-spinner" role="status"><span className="slds-assistive-text">Loading</span></span>
          : value ? <ButtonIcon icon="utility:clear" label="Clear" size="small" className="slds-input__icon slds-input__icon_right" onClick={() => { onChange(''); onSearch?.(''); }} /> : null}
      </div>
    </div>
  );
});

export interface TextareaProps extends FieldProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly rows?: number;
  readonly placeholder?: string;
  readonly maxLength?: number;
  readonly readOnly?: boolean;
  readonly autoFocus?: boolean;
  readonly onBlur?: () => void;
  /** "notes": a box for long notes, black 15px text. */
  readonly look?: 'normal' | 'notes';
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({ value, onChange, rows, placeholder, maxLength, readOnly, autoFocus, onBlur, look, ...p }, ref) {
  const left: ReactNode = p.hint ?? (maxLength && value.length > maxLength * 0.9 ? `${maxLength - value.length} characters remaining` : undefined);
  const ids = useField({ ...p, hint: left });
  return (
    <FormElement {...p} hint={left} ids={ids}>
      <textarea
        ref={ref} id={ids.id} className={cx('slds-textarea', look === 'notes' && 'sf-textarea_notes')} value={value} rows={rows} placeholder={placeholder} maxLength={maxLength}
        readOnly={readOnly} disabled={p.disabled} required={p.required} autoFocus={autoFocus} aria-describedby={ids.describedBy} aria-invalid={ids.invalid}
        onChange={(e) => onChange(e.target.value)} onBlur={onBlur}
      />
    </FormElement>
  );
});
