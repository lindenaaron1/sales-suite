import { useState } from 'react';
import { NOT_A_NAME, WITHOUT_CALENDAR, type CalendarsView, type ObjectCalendar } from '../../../../packages/platform/src/calendar-api.js';
import type { FieldDef } from '../../../../packages/platform/src/contracts.js';
import { useAskToClose, useDiffers } from '../../lib/unsaved';
import { Button, Combobox, HelpText, InlineAlert, Input, Modal } from '../../ui';
import { messageOf } from '../api/client';
import { useCrm, useDescribe, useLoad, useSession } from '../api/context';
import { typeOf } from '../fields/kinds';
import { useCalendarCalls } from './calls';

const REQUIRED = 'Complete this field.';
const isDate = (f: FieldDef): boolean => ['date', 'datetime'].includes(typeOf(f));
const choices = (fields: readonly FieldDef[]) => fields.map((f) => ({ value: f.name, label: f.label })).sort((a, b) => a.label.localeCompare(b.label));

export interface CreateCalendarWindowProps {
  /** Null for a new one. */
  readonly calendar: ObjectCalendar | null;
  readonly onClose: () => void;
  readonly onSaved: (view: CalendarsView) => void;
}

/** A calendar made from the dates of an object, in two steps; an existing one opens at the second. */
export function CreateCalendarWindow({ calendar, onClose, onSaved }: CreateCalendarWindowProps) {
  const crm = useCrm();
  const calls = useCalendarCalls();
  const { objects } = useSession();
  const [step, setStep] = useState<1 | 2>(calendar ? 2 : 1);
  const [object, setObject] = useState<string | null>(calendar?.object ?? null);
  const [name, setName] = useState(calendar?.name ?? '');
  const [startField, setStart] = useState<string | null>(calendar?.startField ?? null);
  const [endField, setEnd] = useState<string | null>(calendar?.endField ?? null);
  const [list, setList] = useState<string | null>(calendar?.list ?? null);
  const [nameField, setNameField] = useState<string | null>(calendar?.nameField ?? null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { close, saved } = useAskToClose(useDiffers(object, name, startField, endField, list, nameField), onClose);
  const describe = useDescribe(object);
  const lists = useLoad(object && `calendar-lists:${object}`, () => crm.lists(object!));
  const fields = describe?.name === object ? describe?.fields ?? [] : [];
  const start = fields.find((f) => f.name === startField);
  const missing = (value: string | null): string | null => (tried && !value?.trim() ? REQUIRED : null);

  const pickObject = (next: string | null): void => {
    if (next === object) return;
    setObject(next);
    for (const clear of [setStart, setEnd, setList, setNameField]) clear(null);
  };
  const next = (): void => { setTried(!object); if (object) setStep(2); };
  const save = async (): Promise<void> => {
    setTried(true);
    if (!object || !name.trim() || !startField || !nameField) return;
    setBusy(true);
    setError(null);
    try {
      const view = await calls.save(calendar?.id ?? null, { name: name.trim(), object, startField, endField, list, nameField });
      saved();
      onSaved(view);
      onClose();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  const title = calendar ? 'Edit Calendar' : 'Create Calendar';
  if (step === 1) {
    return (
      <Modal title={title} tagline="Step 1 of 2" requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" onClick={next}>Next</Button></>}>
        <div className="dl-form">
          <p><strong>Create a calendar from a standard or custom object.</strong></p>
          <Combobox label="Object" required placeholder="Select..." value={object} onChange={pickObject} error={missing(object)}
            options={objects.filter((o) => o.searchable && !WITHOUT_CALENDAR.includes(o.name)).map((o) => ({ value: o.name, label: o.label })).sort((a, b) => a.label.localeCompare(b.label))} />
        </div>
      </Modal>
    );
  }
  return (
    <Modal title={title} tagline={calendar ? undefined : 'Step 2 of 2'} requiredNote onClose={close} footerStart={calendar ? undefined : <Button onClick={() => { setTried(false); setStep(1); }}>Back</Button>}
      footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy || !describe} onClick={() => void save()}>Save</Button></>}>
      {error && <InlineAlert variant="error">{error}</InlineAlert>}
      <div className="dl-form">
        <Input label="Calendar Name" required maxLength={80} value={name} onChange={setName} error={missing(name)} />
        <h3 className="dl-cal-form-head">Start and Duration of Calendar Items<HelpText text="Choose fields to determine the dates of items in your calendar." /></h3>
        <Combobox label="Field for Start" required placeholder="Select..." value={startField} options={choices(fields.filter(isDate))} error={missing(startField)}
          helpText="A field that holds only a date shows its items at the top, as all-day items." onChange={(f) => { setStart(f); setEnd(null); }} />
        <Combobox label="Field for End" noneOption placeholder="None" value={endField} disabled={!start} options={start ? choices(fields.filter((f) => f.name !== startField && typeOf(f) === typeOf(start))) : []}
          helpText="Select a field to define a duration for the items in your calendar." onChange={setEnd} />
        <Combobox label="Apply a Filter" noneOption placeholder="None" value={list} options={(lists.data?.lists ?? []).filter((l) => !/^RecentlyViewed/.test(l.name)).map((l) => ({ value: l.name, label: l.label }))}
          helpText="Filter choices include list views for the object you've selected." onChange={setList} />
        <Combobox label="Field Name to Display" required placeholder="Select..." value={nameField} options={choices(fields.filter((f) => !NOT_A_NAME.includes(typeOf(f)) && f.type !== 'id'))} error={missing(nameField)}
          helpText="Select a field name to represent the items in this calendar." onChange={setNameField} />
      </div>
    </Modal>
  );
}
