import { useState } from 'react';
import { FormElement, isEmail, PillRow, useField } from '../../ui';
import { addressesIn } from './addresses';

export interface AddressInputProps {
  readonly label: string;
  readonly value: readonly string[];
  readonly onChange: (value: readonly string[]) => void;
  /** Whose address it is, by the address in small letters: the box then shows the name. */
  readonly names?: Readonly<Record<string, string>>;
}

/** E-mail addresses as boxes with an X. Enter, a comma, a space or leaving the field makes a box of what was typed. */
export function AddressInput({ label, value, onChange, names = {} }: AddressInputProps) {
  const wrong = value.find((a) => !isEmail(a));
  const error = wrong ? `"${wrong}" is not an e-mail address.` : null;
  const ids = useField({ error });
  const [typed, setTyped] = useState('');
  const take = (text: string): void => {
    const added = addressesIn(text).all.filter((a, i, all) => all.indexOf(a) === i && !value.includes(a));
    setTyped('');
    if (added.length) onChange([...value, ...added]);
  };
  return (
    <FormElement label={label} error={error} ids={ids} className="dl-row-main">
      <div className="dl-addresses">
        {value.length > 0 && <PillRow label={`${label}: addresses`} items={value.map((a) => ({ id: a, label: names[a.toLowerCase()] ? `${names[a.toLowerCase()]} <${a}>` : a }))} onRemove={(a) => onChange(value.filter((x) => x !== a))} />}
        <input id={ids.id} type="text" className="slds-input" autoComplete="off" aria-describedby={ids.describedBy} aria-invalid={ids.invalid} value={typed}
          onChange={(e) => (/[,;\s]$/.test(e.target.value) ? take(e.target.value) : setTyped(e.target.value))}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text');
            if (!/[,;\s]/.test(text.trim())) return;
            e.preventDefault();
            take(`${typed}${text}`);
          }}
          onBlur={() => take(typed)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); take(typed); }
            if (e.key === 'Backspace' && typed === '' && value.length) onChange(value.slice(0, -1));
          }} />
      </div>
    </FormElement>
  );
}
