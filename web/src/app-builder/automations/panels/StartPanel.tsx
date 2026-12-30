import { Button, Checkbox, Combobox, DatePicker, InlineAlert, RadioGroup, TimePicker } from '../../../ui';
import type { JsonObject } from '../../engine';
import { useGo } from '../../frame/leave';
import { useEditor } from '../editor/context';
import { explorerPath } from '../explorer/paths';
import { flowType, FLOW_TYPES, freeName, namesIn, objects, patch, put, putAt, startOf, text } from '../model/body';
import { BEFORE_SAVE_NOTE } from '../model/kinds';
import { FormulaBox } from '../resources/FormulaBox';
import { Filters, ObjectInput, useObject } from './fields';
import { NameInput } from './Names';
import { Offset } from './Wait';

interface PartProps { readonly start: JsonObject; readonly disabled: boolean; readonly change: (start: JsonObject, key?: string) => void }

/** What starts the automation. */
export function StartPanel({ disabled }: { readonly disabled: boolean }) {
  const { body, dispatch } = useEditor();
  const start = startOf(body);
  const type = flowType(body);
  const change = (next: JsonObject, key?: string): void => dispatch({ type: 'edit', body: (now) => ({ ...now, start: next }), ...(key !== undefined && { key: `start ${key}` }) });
  const parts = { start, disabled, change };
  if (type === 'record') return <RecordStart {...parts} />;
  if (type === 'scheduled') return <ScheduleStart {...parts} />;
  return (
    <section className="fb-part">
      <h3>{FLOW_TYPES[type]}</h3>
      <p className="lb-weak">{type === 'screen' ? 'A person starts this automation: from a button or a component on a page.' : 'Another automation, or a button, starts this automation. It has no screens.'}</p>
    </section>
  );
}

/** The conditions for a record, or a formula in place of them. */
function Entry({ start, disabled, change, label }: PartProps & { readonly label: string }) {
  const formula = 'filterFormula' in start;
  const object = text(start['object']);
  return (
    <>
      {text(start['triggerType']) === 'Scheduled' ? null : (
        <RadioGroup label="Set Entry Conditions" disabled={disabled} value={formula ? 'formula' : 'conditions'} options={[{ value: 'conditions', label: 'With conditions' }, { value: 'formula', label: 'Formula Evaluates to True' }]}
          onChange={(v) => change(v === 'formula' ? patch(start, { filterFormula: '', filterLogic: undefined, filters: undefined }) : patch(start, { filterFormula: undefined }))} />
      )}
      {formula ? <FormulaBox label="Formula" required dataType="Boolean" disabled={disabled} value={text(start['filterFormula'])} onChange={(v) => change({ ...start, filterFormula: v }, 'formula')} />
        : <Filters holder={start} object={object} disabled={disabled} atStart={text(start['triggerType']) !== 'Scheduled'} label={label} onChange={(next, key) => change(objects(next['filters']).length ? next : patch(next, { filters: undefined, filterLogic: undefined }), key)} />}
    </>
  );
}

function RecordStart(parts: PartProps) {
  const { start, disabled, change } = parts;
  const go = useGo();
  const object = text(start['object']);
  const label = useEditor().objects.find((o) => o.value === object)?.label ?? object;
  const event = text(start['recordTriggerType']) || 'Create';
  const updates = event === 'Update' || event === 'CreateAndUpdate';
  const conditions = objects(start['filters']).length > 0 || 'filterFormula' in start;
  const before = start['triggerType'] === 'RecordBeforeSave';
  const setEvent = (v: string): void => change(patch(start, {
    recordTriggerType: v, ...(v === 'Delete' ? { triggerType: 'RecordBeforeDelete', scheduledPaths: undefined } : event === 'Delete' ? { triggerType: 'RecordAfterSave' } : {}),
    ...(v === 'Create' || v === 'Delete' ? { doesRequireRecordChangedToMeetCriteria: undefined } : {}),
  }));
  return (
    <>
      <section className="fb-part lb-form"><h3>Select Object</h3><ObjectInput value={object} disabled={disabled} onChange={(v) => change(patch(start, { object: v, filters: undefined, filterLogic: undefined }))} /></section>
      <section className="fb-part lb-form">
        <h3>Configure Trigger</h3>
        <RadioGroup label="Trigger the Automation When" required disabled={disabled} value={event} onChange={setEvent}
          options={[{ value: 'Create', label: 'A record is created' }, { value: 'Update', label: 'A record is updated' }, { value: 'CreateAndUpdate', label: 'A record is created or updated' }, { value: 'Delete', label: 'A record is deleted' }]} />
      </section>
      {object ? (
        <section className="fb-part lb-form">
          <Entry {...parts} label="Condition Requirements" />
          {updates && conditions ? (
            <RadioGroup label="When to Run the Automation for Updated Records" disabled={disabled} value={start['doesRequireRecordChangedToMeetCriteria'] === true ? 'changed' : 'always'} onChange={(v) => change(put(start, 'doesRequireRecordChangedToMeetCriteria', v === 'changed' ? true : undefined))}
              options={[{ value: 'always', label: 'Every time a record is updated and meets the condition requirements' }, { value: 'changed', label: 'Only when a record is updated to meet the condition requirements' }]} />
          ) : null}
        </section>
      ) : null}
      {event === 'Delete' ? null : (
        <section className="fb-part lb-form">
          <RadioGroup label="Optimize the Automation for" required disabled={disabled} value={before ? 'before' : 'after'} onChange={(v) => change(patch(start, { triggerType: v === 'before' ? 'RecordBeforeSave' : 'RecordAfterSave', ...(v === 'before' && { scheduledPaths: undefined }) }))}
            options={[{ value: 'before', label: 'Fast Field Updates', description: 'Change fields of the record that starts the automation. It runs just before the record is saved, which is the fastest way.' }, { value: 'after', label: 'Actions and Related Records', description: 'Change any record and run actions, such as an e-mail. It runs after the record is saved.' }]} />
          {before ? <InlineAlert variant="info">{BEFORE_SAVE_NOTE}</InlineAlert> : null}
        </section>
      )}
      {before || event === 'Delete' ? null : <Paths {...parts} object={object} />}
      {object ? <section className="fb-part"><Button variant="base" onClick={() => go(`${explorerPath(object)}?event=${event === 'CreateAndUpdate' ? 'Create' : event}`)}>Open the Order of Automations for {label}</Button></section> : null}
    </>
  );
}

const ASYNC = 'AsyncAfterCommit';

function Paths({ start, disabled, change, object: name }: PartProps & { readonly object: string }) {
  const { body } = useEditor();
  const object = useObject(name);
  const paths = objects(start['scheduledPaths']);
  const set = (next: readonly JsonObject[], key?: string): void => change(put(start, 'scheduledPaths', next.length ? [...next] : undefined), key);
  const async = paths.some((p) => p['pathType'] === ASYNC);
  const add = (): void => {
    const n = paths.filter((p) => p['pathType'] !== ASYNC).length + 1;
    set([...paths, { label: `Scheduled Path ${n}`, name: freeName(namesIn(body), `Scheduled_Path_${n}`), offsetNumber: 1, offsetUnit: 'Days', timeSource: 'RecordTriggerEvent' }]);
  };
  return (
    <section className="fb-part lb-form">
      <h3>Scheduled Paths</h3>
      {paths.some((p) => p['timeSource'] === 'RecordField') ? <p className="lb-weak">A path around a date doesn't run when that date is in the past and the path's own time was over more than a day ago.</p> : null}
      <Checkbox label="Add Asynchronous Path" helpText="Runs a moment after the record is saved, on its own." disabled={disabled} checked={async} onChange={(v) => set(v ? [{ pathType: ASYNC }, ...paths] : paths.filter((p) => p['pathType'] !== ASYNC))} />
      {paths.map((p, i) => (p['pathType'] === ASYNC ? null : (
        <div key={i} className="fb-box lb-form" role="group" aria-label={`Path ${text(p['label'])}`}>
          <NameInput owner={p} labels={{ label: 'Path Label', name: 'API Name' }} disabled={disabled} onLabel={(v) => set(putAt(paths, i, { ...p, label: v }), `path label ${i}`)} />
          {object ? (
            <Combobox label="Time Source" required disabled={disabled} value={p['timeSource'] === 'RecordField' ? text(p['recordField']) : ' trigger'} onChange={(v) => { if (v) set(putAt(paths, i, v === ' trigger' ? patch(p, { timeSource: 'RecordTriggerEvent', recordField: undefined }) : { ...p, timeSource: 'RecordField', recordField: v })); }}
              options={[{ value: ' trigger', label: 'When the record is created or updated' }, ...object.fields.filter((f) => f.type === 'date' || f.type === 'datetime').map((f) => ({ value: f.name, label: f.label, description: f.name }))]} />
          ) : null}
          <Offset sided={p['timeSource'] === 'RecordField'} disabled={disabled} amount={typeof p['offsetNumber'] === 'number' ? p['offsetNumber'] : 0} unit={text(p['offsetUnit']) || 'Days'} onChange={(offsetNumber, offsetUnit) => set(putAt(paths, i, { ...p, offsetNumber, offsetUnit }), `path offset ${i}`)} />
          <div className="lb-buttons"><Button variant="text-destructive" disabled={disabled} onClick={() => set(paths.filter((_, n) => n !== i))}>Remove Path</Button></div>
        </div>
      )))}
      <div><Button icon="utility:add" disabled={disabled || !name} onClick={add}>Add Scheduled Path</Button></div>
    </section>
  );
}

function ScheduleStart(parts: PartProps) {
  const { start, disabled, change } = parts;
  const given = start['schedule'];
  const schedule: JsonObject = typeof given === 'object' && given !== null && !Array.isArray(given) ? given : {};
  const set = (more: JsonObject): void => change({ ...start, schedule: { ...schedule, ...more } });
  const object = text(start['object']);
  return (
    <>
      <section className="fb-part lb-form">
        <h3>Set a Schedule</h3>
        <DatePicker label="Start Date" required disabled={disabled} value={text(schedule['startDate']).slice(0, 10) || null} onChange={(v) => set({ startDate: v ?? '' })} />
        <TimePicker label="Start Time" required disabled={disabled} value={text(schedule['startTime']).slice(0, 5) || null} onChange={(v) => set({ startTime: v ? `${v}:00.000Z` : '' })} />
        <Combobox label="Frequency" required disabled={disabled} value={text(schedule['frequency']) || null} options={['Once', 'Daily', 'Weekdays', 'Weekly'].map((v) => ({ value: v, label: v }))} onChange={(v) => v && set({ frequency: v })} />
        <p className="lb-weak">Times are in the time zone you chose in Settings. It first runs at the next of these times after you switch it on.</p>
      </section>
      <section className="fb-part lb-form">
        <h3>Choose Object (Optional)</h3>
        <p className="lb-weak">With an object, the automation runs once for each record that meets the conditions.</p>
        <ObjectInput required={false} value={object} disabled={disabled} onChange={(v) => change(patch(start, { object: v, filters: undefined, filterLogic: undefined }))} />
        {object ? <><Button disabled={disabled} onClick={() => change(patch(start, { object: undefined, filters: undefined, filterLogic: undefined }))}>Remove Object</Button><Entry {...parts} label="Condition Requirements" /></> : null}
      </section>
    </>
  );
}
