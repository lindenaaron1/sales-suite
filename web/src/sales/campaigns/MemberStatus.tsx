import { useState } from 'react';
import { useDescribe, fieldNamed } from '../api/context';
import { Combobox, RadioGroup } from '../../ui';

const useStatuses = () => (fieldNamed(useDescribe('CampaignMember'), 'Status')?.picklist ?? []).filter((p) => p.active !== false);

/** The status chosen in a window: at first the field's default value. */
export function useMemberStatus(): readonly [string, (status: string) => void] {
  const statuses = useStatuses();
  const [picked, setPicked] = useState<string | null>(null);
  return [picked ?? (statuses.find((p) => p.default) ?? statuses[0])?.value ?? '', setPicked];
}

export function MemberStatus({ value, onChange }: { readonly value: string; readonly onChange: (status: string) => void }) {
  const options = useStatuses().map((p) => ({ value: p.value, label: p.label }));
  return <Combobox label="Member Status" required options={options} value={value} onChange={(v) => v && onChange(v)} />;
}

const CHOICES = [{ value: 'keep', label: "Don't overwrite existing member statuses" }, { value: 'overwrite', label: 'Overwrite existing member statuses' }] as const;
export function Overwrite({ value, onChange }: { readonly value: boolean; readonly onChange: (overwrite: boolean) => void }) {
  return <RadioGroup label="If a member is in the campaign already" options={CHOICES} value={value ? 'overwrite' : 'keep'} onChange={(v) => onChange(v === 'overwrite')} />;
}
