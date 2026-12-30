import { useState, type ReactNode } from 'react';
import { Button, cx, FormElement, useField, type FieldProps } from '../ui';
import { strengthOf } from '../lib/password';

export interface EntryProps extends FieldProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** What the browser's own list of passwords may put in: `username`, `current-password`, `new-password`, `one-time-code`. */
  readonly fill?: string;
  readonly secret?: boolean;
  readonly numbers?: boolean;
  readonly maxLength?: number;
  readonly autoFocus?: boolean;
  readonly name?: string;
}

/** A one-line box that the browser's list of passwords knows. A secret has a button that shows it. */
export function Entry({ value, onChange, fill = 'off', secret = false, numbers = false, maxLength, autoFocus, name, ...field }: EntryProps) {
  const [shown, setShown] = useState(false);
  const ids = useField(field);
  const box = (
    <input
      id={ids.id} className={cx('slds-input', numbers && 'tm-code')} type={secret && !shown ? 'password' : 'text'} value={value} name={name} maxLength={maxLength} autoComplete={fill} autoFocus={autoFocus} data-autofocus={autoFocus || undefined}
      inputMode={numbers ? 'numeric' : undefined} autoCapitalize="none" autoCorrect="off" spellCheck={false} required={field.required} disabled={field.disabled} aria-describedby={ids.describedBy} aria-invalid={ids.invalid} onChange={(e) => onChange(e.target.value)}
    />
  );
  return (
    <FormElement {...field} ids={ids}>
      {secret ? <div className="tm-secret">{box}<Button variant="base" aria-pressed={shown} aria-label={`Show: ${field.label}`} disabled={field.disabled} onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</Button></div> : box}
    </FormElement>
  );
}

const TONES = ['short', 'weak', 'good', 'strong'] as const;

export interface NewPasswordProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly again: string;
  readonly onAgain: (value: string) => void;
  /** Names a password should not hold. */
  readonly names?: readonly string[];
  readonly error?: string | null;
  readonly autoFocus?: boolean;
  readonly label?: string;
}

/** A new password, typed twice, with a bar that shows how good it is. */
export function NewPassword({ value, onChange, again, onAgain, names, error, autoFocus, label = 'New password' }: NewPasswordProps): ReactNode {
  const { level, text } = strengthOf(value, names);
  const differs = again !== '' && !value.startsWith(again);
  return (
    <>
      <div className="tm-new-password">
        <Entry secret required label={label} value={value} onChange={onChange} fill="new-password" name="new-password" error={error} autoFocus={autoFocus} />
        <div className={`tm-meter tm-meter_${TONES[level]}`} role="meter" aria-label="How good the password is" aria-valuemin={0} aria-valuemax={3} aria-valuenow={level} aria-valuetext={text}><span /><span /><span /></div>
        <p className="tm-meter-text" aria-live="polite">{text}</p>
      </div>
      <Entry secret required label="The same password again" value={again} onChange={onAgain} fill="new-password" name="new-password-again" error={differs ? 'The two passwords are not the same.' : null} />
    </>
  );
}

/** Why the two boxes can't be sent yet; null when they can. */
export function passwordProblem(password: string, again: string): string | null {
  const { level, text } = strengthOf(password);
  if (level === 0) return password === '' ? 'Type a password.' : `The password is too short: ${text.toLowerCase()}`;
  return password === again ? null : 'The two passwords are not the same.';
}
