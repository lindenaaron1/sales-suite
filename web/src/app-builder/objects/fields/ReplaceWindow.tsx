import { useState } from 'react';
import { Button, Combobox, InlineAlert, Input, Modal, RadioGroup, Spinner, useToast } from '../../../ui';
import { useRequest } from '../../designs/windows';
import type { FieldDef, ObjectDef } from '../../engine';
import { useApi } from '../../frame/context';
import { replaceProblems } from './draft';
import { replaceValue } from './requests';

interface ReplaceWindowProps {
  readonly object: ObjectDef;
  readonly field: FieldDef;
  readonly onClose: () => void;
}

/** "Replace" of a picklist: another value in every record that holds this one. */
export function ReplaceWindow({ object, field, onClose }: ReplaceWindowProps) {
  const api = useApi();
  const toast = useToast();
  const { busy, error, clear, run } = useRequest();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState<string | null>(null);
  const [blank, setBlank] = useState(false);
  const [tried, setTried] = useState(false);
  const problems = replaceProblems(from, to, blank);
  const shown = tried ? problems : {};
  const close = (): void => { if (!busy) onClose(); };
  const submit = (): void => {
    setTried(true);
    if (busy || problems.from || problems.to) return;
    void run(async () => {
      const { count } = await replaceValue(api, object.name, field.name, { from, to: blank ? null : to });
      toast(count === 0
        ? { variant: 'info', title: `No record has "${from}" in "${field.label}".`, message: 'Nothing was changed.' }
        : { variant: 'success', title: `"${from}" was replaced in ${count === 1 ? '1 record' : `${count.toLocaleString('en-US')} records`}.` });
      onClose();
    });
  };
  return (
    <Modal title={`Replace a Value of ${field.label}`} requiredNote onClose={close} footer={<><Button disabled={busy} onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={submit}>Replace</Button></>}>
      <div className="lb-form">
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        <InlineAlert variant="warning">This can't be undone. It changes every {object.label} record with this value, also those in the Recycle Bin, and their Last Modified date. Automations and validation rules don't run.</InlineAlert>
        <Input label="Value to replace" required disabled={busy} error={shown.from} value={from} hint="Letter for letter, as the records have it. It may be a value the list no longer has." onChange={(v) => { clear(); setFrom(v); }} />
        <RadioGroup label="Replace with" disabled={busy} value={blank ? 'blank' : 'value'} onChange={(v) => { clear(); setBlank(v === 'blank'); }}
          options={[{ value: 'value', label: 'Another value' }, { value: 'blank', label: 'Blank', disabled: field.required === true }]} />
        {blank ? null : <Combobox label="New Value" required disabled={busy} error={shown.to} value={to} options={(field.picklist ?? []).map((v) => ({ value: v.value, label: v.active === false ? `${v.label} (inactive)` : v.label }))} onChange={(v) => { clear(); setTo(v); }} />}
        {busy ? <Spinner size="small" label="Replacing the value. With many records this takes a while." /> : null}
      </div>
    </Modal>
  );
}
