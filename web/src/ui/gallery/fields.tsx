import { useState } from 'react';
import { Checkbox, CheckboxGroup, CheckboxToggle, Combobox, DatePicker, DateTimeInput, DualListbox, Input, Lookup, RadioGroup, RichTextEditor, SearchInput, Textarea, TimePicker, type LookupItem } from '..';
import { PEOPLE } from './sample';

const COLORS = ['Blue', 'Green', 'Orange', 'Purple', 'Red', 'Yellow'].map((c) => ({ value: c.toLowerCase(), label: c }));

export function FieldsPage() {
  const [t, setT] = useState({ text: 'Widget Works', phone: '5555550123', email: 'avery@example.com', url: 'www.example.com', area: 'Notes about the plan.', search: '', html: '<p>Hello <b>there</b></p>' });
  const [n, setN] = useState<{ number: number | null; currency: number | null; percent: number | null }>({ number: 1234, currency: 98765.4, percent: 0.85 });
  const [c, setC] = useState({ check: true, toggle: true, radio: 'a', scope: 'one', group: ['x'], days: ['mo', 'we'] });
  const [pick, setPick] = useState<string | null>('green');
  const [find, setFind] = useState<string | null>(null);
  const [many, setMany] = useState<string[]>(['blue', 'red']);
  const [person, setPerson] = useState<LookupItem | null>(null);
  const [people, setPeople] = useState<LookupItem[]>([PEOPLE[1]!]);
  const [typed, setTyped] = useState('');
  const [dual, setDual] = useState(['green', 'red']);
  const [date, setDate] = useState<string | null>('2026-12-31');
  const [time, setTime] = useState<string | null>('14:30');
  const [moment, setMoment] = useState<string | null>('2026-12-31T20:30:00.000Z');
  const [made, setMade] = useState('');
  const text = (k: keyof typeof t) => ({ value: t[k], onChange: (v: string): void => setT((o) => ({ ...o, [k]: v })) });
  const results = PEOPLE.filter((p) => p.label.toLowerCase().includes(typed.toLowerCase()));
  return (
    <div style={{ padding: 16 }}>
      <div className="slds-card slds-p-around_medium" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px 24px', alignItems: 'start' }}>
        <Input label="Company" required helpText="The name on the invoice." {...text('text')} />
        <Input label="Phone" type="phone" {...text('phone')} />
        <Input label="Email" type="email" {...text('email')} />
        <Input label="Website" type="url" {...text('url')} />
        <Input label="Employees" type="number" value={n.number} onChange={(v) => setN((o) => ({ ...o, number: v }))} />
        <Input label="Order Value" type="currency" value={n.currency} onChange={(v) => setN((o) => ({ ...o, currency: v }))} />
        <Input label="Fee" type="percent" value={n.percent} onChange={(v) => setN((o) => ({ ...o, percent: v }))} />
        <Input label="Wrong" required value="" onChange={() => undefined} error="Complete this field." />
        <Input label="Off" disabled value="Not for change" onChange={() => undefined} />
        <Combobox label="Color" options={COLORS} value={pick} onChange={setPick} noneOption />
        <Combobox label="Find a color" searchable options={COLORS} value={find} onChange={setFind} placeholder="Search..." />
        <Combobox label="Colors" multiple pills options={COLORS} value={many} onChange={setMany} />
        <Lookup label="Contact" objectPlural="Contacts" results={results} recent={PEOPLE} onSearch={setTyped} value={person} onChange={setPerson} newLabel="New Contact" onNew={(v) => setMade(v || 'empty')} onShowAll={() => undefined} />
        <Lookup label="People" multiple objectPlural="Contacts" results={results} recent={PEOPLE} onSearch={setTyped} value={people} onChange={setPeople} />
        <SearchInput label="Search this list" placeholder="Search this list..." {...text('search')} />
        <DatePicker label="Close Date" value={date} onChange={setDate} />
        <TimePicker label="Time" value={time} onChange={setTime} />
        <DateTimeInput label="Start" value={moment} onChange={setMoment} />
        <Textarea label="Description" {...text('area')} />
        <div><Checkbox label="Email opt out" checked={c.check} onChange={(v) => setC((o) => ({ ...o, check: v }))} /><Checkbox label="Partly" checked={false} indeterminate onChange={() => undefined} /><CheckboxToggle label="Active" checked={c.toggle} onChange={(v) => setC((o) => ({ ...o, toggle: v }))} /></div>
        <div><RadioGroup label="Visibility" options={[{ value: 'a', label: 'Only me' }, { value: 'b', label: 'Everyone' }]} value={c.radio} onChange={(v) => setC((o) => ({ ...o, radio: v }))} /><RadioGroup label="Scope" look="button" options={[{ value: 'one', label: 'This one' }, { value: 'all', label: 'All' }]} value={c.scope} onChange={(v) => setC((o) => ({ ...o, scope: v }))} /></div>
        <CheckboxGroup label="Kinds" options={[{ value: 'x', label: 'Calls' }, { value: 'y', label: 'Emails' }]} value={c.group} onChange={(v) => setC((o) => ({ ...o, group: v }))} />
        <CheckboxGroup label="Days" look="button" options={['Mo', 'Tu', 'We', 'Th', 'Fr'].map((d) => ({ value: d.toLowerCase(), label: d }))} value={c.days} onChange={(v) => setC((o) => ({ ...o, days: v }))} />
        <div style={{ gridColumn: '1 / -1' }}><DualListbox label="Fields" options={COLORS} value={dual} onChange={setDual} availableLabel="Available Fields" selectedLabel="Visible Fields" requiredValues={['green']} /></div>
        <div style={{ gridColumn: '1 / -1' }}><RichTextEditor label="Body" {...text('html')} /></div>
      </div>
      <output id="values">{JSON.stringify({ ...t, ...n, pick, find, many, person: person?.id ?? null, dual, date, time, moment, made })}</output>
    </div>
  );
}
