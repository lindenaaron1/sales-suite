import { useState } from 'react';
import { Button, ButtonIcon, DualListbox, Input } from '../../../ui';
import { useSession } from '../../frame/context';

/** A tab is kept by its API name, a website as `Label=https://...`. */
export const isAddress = (item: string): boolean => /^[^=]+=https?:\/\//i.test(item);

interface LaunchItemsProps {
  readonly label: string;
  readonly max: number;
  readonly value: readonly string[];
  readonly disabled: boolean;
  readonly onChange: (value: string[]) => void;
}
/** The Launchpad's shortcuts: tabs, pages and websites. */
export function LaunchItems({ label, max, value, disabled, onChange }: LaunchItemsProps) {
  const tabs = useSession().tabs ?? [];
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const sites = value.filter(isAddress);
  const items = value.filter((v) => !isAddress(v));
  const good = name.trim() !== '' && /^https?:\/\/\S+$/i.test(address.trim());
  return (
    <>
      <DualListbox label={label} disabled={disabled} options={tabs.map((t) => ({ value: t.name, label: t.label }))} value={items} max={max - sites.length} rows={6} onChange={(next) => onChange([...next, ...sites])} />
      <h4 className="lb-group">Websites</h4>
      <ul className="lb-rows">
        {sites.map((s) => (
          <li key={s} className="lb-row"><span className="lb-row-link">{s.slice(0, s.indexOf('='))}</span>{disabled ? null : <ButtonIcon icon="utility:close" size="small" label={`Delete ${s.slice(0, s.indexOf('='))}`} onClick={() => onChange(value.filter((v) => v !== s))} />}</li>
        ))}
      </ul>
      {disabled || value.length >= max ? null : (
        <>
          <Input label="Website Name" value={name} onChange={(v) => setName(v.replaceAll('=', ''))} />
          <Input label="Web Address" type="url" value={address} onChange={setAddress} placeholder="https://www.example.com" />
          <Button disabled={!good} onClick={() => { onChange([...value, `${name.trim()}=${address.trim()}`]); setName(''); setAddress(''); }}>Add Website</Button>
        </>
      )}
    </>
  );
}
