import { useEffect, useRef, useState } from 'react';
import { Button, ButtonIcon, Checkbox, Combobox, InlineAlert, Panel, PanelResizer, RadioGroup, type LookupItem } from '../../../ui';
import { messageOf } from '../../api/client';
import type { JsonObject } from '../../engine';
import { useApi, useSession } from '../../frame/context';
import { useEditor } from '../editor/context';
import type { FlowScreenView } from '../../../../../packages/platform/src/api';
import { QuestionBox } from '../../../sales/record/FlowScreens';
import type { DebugResult } from '../flow';
import { flowType, objects, startOf, text } from '../model/body';
import { fieldType } from '../flow';
import { FieldInput, useObject } from '../panels/fields';
import { choicesOf } from '../panels/types';
import { FIRST_CHOICES, inputsOf, missingChoice, pathsOf, requestOf, takesRecord, waysOf, type DebugChoices } from './request';
import { ScreenRun } from './ScreenRun';
import { RecordBox } from './RecordBox';
import { Result } from './Trace';
import { TypedInput } from './TypedInput';

const TYPES: Readonly<Record<string, string>> = { Boolean: 'boolean', Number: 'double', Currency: 'currency', Date: 'date', DateTime: 'datetime' };
const REAL = 'It changes real records, and the changes stay. The automation can also change other records that it finds. E-mails are only written down, never sent.';
/** No path has a name with a space. */
const NOW = ' now';

export interface DebugPanelProps {
  /** `run`: for real, so the changes stay. */
  readonly mode: 'debug' | 'run';
  /** The saved version on the canvas; null when the canvas has changes that are not saved. */
  readonly version: number | null;
  readonly onShow: (name: string) => void;
  readonly onClose: () => void;
}
type Asked = NonNullable<FlowScreenView['question']>;
type Ran = { readonly at: number; readonly rollback: boolean } & ({ readonly screens: JsonObject } | { readonly result: DebugResult } | { readonly question: Asked });

/** "Debug" at the left of the canvas: what the run starts with, and what it did. */
export function DebugPanel({ mode, version, onShow, onClose }: DebugPanelProps) {
  const { body, name, state } = useEditor();
  const api = useApi();
  const first: DebugChoices = { ...FIRST_CHOICES, rollback: mode === 'debug' };
  const [choices, setChoices] = useState(first);
  const [record, setRecord] = useState<LookupItem | null>(null);
  const [width, setWidth] = useState(380);
  const [ran, setRan] = useState<Ran | null>(null);
  const [now, setNow] = useState<{ readonly busy: boolean; readonly error: string | null }>({ busy: false, error: null });
  const set = (more: Partial<DebugChoices>): void => setChoices((c) => ({ ...c, ...more }));
  const ways = waysOf(body);
  const as = ways.includes(choices.as) ? choices.as : ways[0]!;
  const object = text(startOf(body)['object']);
  const paths = pathsOf(body);
  const missing = missingChoice(body, choices, as);
  const unsaved = version === null;
  const outcome = useRef<HTMLDivElement | null>(null);
  const came = ran !== null || now.error !== null;
  useEffect(() => { if (came) outcome.current?.scrollIntoView({ block: 'start' }); }, [came, ran?.at]);

  /** `confirmed`: the yes to the question that came in place of a run. */
  const run = async (confirmed?: number): Promise<void> => {
    const request = requestOf({ name, label: state.now.label || name, body, version }, choices, as);
    const about = { at: (ran?.at ?? 0) + 1, rollback: choices.rollback };
    setRan(null);
    // The screens start their run themselves once they are drawn.
    if (objects(body['screens']).length) { setRan({ ...about, screens: request }); return; }
    setNow({ busy: true, error: null });
    try {
      const answer = await api.call<{ readonly result: DebugResult } | { readonly question: Asked }>('POST', '/builder/flows/debug', { ...request, ...(confirmed !== undefined && { confirmed }) });
      setRan({ ...about, ...answer });
      setNow({ busy: false, error: null });
    } catch (e) { setNow({ busy: false, error: messageOf(e) }); }
  };
  const reset = (): void => { setChoices(first); setRecord(null); setRan(null); setNow({ busy: false, error: null }); };
  return (
    <Panel side="left" width={width} title={mode === 'debug' ? 'Debug' : 'Run'} onClose={onClose} resizer={<PanelResizer side="left" width={width} onResize={setWidth} min={300} max={700} />}
      footer={<div className="fb-panel-foot"><Button onClick={reset}>Reset {mode === 'debug' ? 'Debug' : 'Run'} Settings</Button><Button variant="brand" disabled={now.busy || missing !== null || (unsaved && !choices.rollback)} title={missing ?? undefined} onClick={() => void run()}>{ran && !('question' in ran) ? 'Run Again' : 'Run'}</Button></div>}>
      {mode === 'run' ? <InlineAlert variant="warning">This run is real. {REAL}</InlineAlert> : null}
      <Inputs body={body} choices={choices} set={set} />
      {takesRecord(body) ? (
        <section className="fb-part lb-form">
          <h3>Triggering Record</h3>
          {ways.length > 1 ? <RadioGroup label="Run the automation as if the record is" value={as} onChange={(v) => set({ as: v, values: [] })} options={[{ value: 'updated', label: 'Updated' }, { value: 'created', label: 'Created' }]} /> : null}
          {as === 'updated' ? <RecordBox label="Record" required object={object} value={record} onChange={(r) => { setRecord(r); set({ recordId: r?.id ?? null }); }} /> : null}
          <Values object={object} as={as} choices={choices} set={set} />
          {flowType(body) === 'record' ? <Checkbox label="Skip start condition requirements" checked={choices.skipEntryConditions} onChange={(v) => set({ skipEntryConditions: v })} /> : null}
          {paths.length ? <Combobox label="Path to Run" value={choices.path ?? NOW} options={[{ value: NOW, label: 'Run Immediately' }, ...paths]} onChange={(v) => set({ path: v === NOW ? null : v })} /> : null}
        </section>
      ) : null}
      <section className="fb-part lb-form">
        <h3>Select {mode === 'debug' ? 'Debug' : 'Run'} Options</h3>
        {mode === 'debug' ? <Checkbox label="Run automation in rollback mode" helpText="Changes to records are undone at the end of the run, and nothing is sent." checked={choices.rollback} disabled={unsaved && choices.rollback} onChange={(v) => set({ rollback: v })} /> : null}
        {unsaved ? <p className="lb-weak">Save the automation first to run it without rollback mode.</p> : null}
        {mode === 'debug' && !choices.rollback ? <InlineAlert variant="warning">Rollback mode is off. {REAL}</InlineAlert> : null}
      </section>
      <div ref={outcome} />
      {now.error ? <InlineAlert variant="error">{now.error}</InlineAlert> : null}
      {ran === null ? null : 'question' in ran ? <><QuestionBox text={ran.question.text} /><div className="lb-buttons"><Button onClick={() => setRan(null)}>Not now</Button><Button variant="brand" disabled={now.busy} onClick={() => void run(ran.question.confirmed)}>Run it</Button></div></>
        : 'screens' in ran ? <ScreenRun key={ran.at} request={ran.screens} rollback={ran.rollback} onShow={onShow} onClose={() => setRan(null)} /> : <Result result={ran.result} rollback={ran.rollback} onShow={onShow} />}
    </Panel>
  );
}

const isRecordId = (name: string): boolean => name.toLowerCase() === 'recordid';

interface PartProps { readonly choices: DebugChoices; readonly set: (more: Partial<DebugChoices>) => void }

function Inputs({ body, choices, set }: PartProps & { readonly body: JsonObject }) {
  const [records, setRecords] = useState<Readonly<Record<string, LookupItem | null>>>({});
  const { objects } = useSession();
  const [about, setAbout] = useState('Lead');
  const inputs = inputsOf(body);
  if (!inputs.length) return null;
  const offered = objects.map((o) => ({ value: o.name, label: o.label })).sort((a, b) => a.label.localeCompare(b.label));
  const object = offered.some((o) => o.value === about) ? about : 'Lead';
  const put = (name: string, value: DebugChoices['inputs'][string] | undefined): void => {
    const { [name]: _, ...rest } = choices.inputs;
    set({ inputs: value === undefined ? rest : { ...rest, [name]: value } });
  };
  return (
    <section className="fb-part lb-form">
      <h3>Input Variables</h3>
      <p className="lb-weak">Fill in what the automation is started with. A value left blank starts with the variable's own default. Collections and records can't be filled in here.</p>
      {inputs.map(({ name, type, usual, can }) => (!can ? null : isRecordId(name)
        ? (
          <div key={name} className="lb-form">
            <Combobox label="Object of the record" searchable value={object} options={offered} onChange={(v) => { if (v) { setAbout(v); put(name, undefined); } }} />
            <RecordBox label={name} object={object} value={choices.inputs[name] === undefined ? null : records[name] ?? null} onChange={(r) => { setRecords((all) => ({ ...all, [name]: r })); put(name, r?.id); }} />
          </div>
        )
        : <TypedInput key={name} label={name} type={TYPES[type] ?? 'string'} helpText={usual ? `Default value: ${usual}` : undefined} value={choices.inputs[name]} onChange={(v) => put(name, v)} />))}
    </section>
  );
}

/** The record's values in this run: the change that starts the flow, or the new record. */
function Values({ object: name, as, choices: { values }, set }: PartProps & { readonly object: string; readonly as: DebugChoices['as'] }) {
  const object = useObject(name);
  if (!object) return null;
  const put = (i: number, next: DebugChoices['values'][number]): void => set({ values: values.map((v, n) => (n === i ? next : v)) });
  return (
    <>
      <h4>{as === 'created' ? 'Field Values of the New Record' : 'Field Values the Update Changes'}</h4>
      {values.map(({ field, value }, i) => {
        const def = object.byName.get(field.toLowerCase());
        return (
          <div key={i} className="fb-box lb-form">
            <FieldInput object={object} value={field} disabled={false} onChange={(f) => put(i, { field: f, value: undefined })} only={(f) => f.updateable || f.createable} />
            {def ? <TypedInput label="Value" type={fieldType(def)} choices={choicesOf(def)} value={value} onChange={(v) => put(i, { field, value: v })} /> : null}
            <div><ButtonIcon icon="utility:delete" label="Remove this field" onClick={() => set({ values: values.filter((_, n) => n !== i) })} /></div>
          </div>
        );
      })}
      <div><Button icon="utility:add" onClick={() => set({ values: [...values, { field: '', value: undefined }] })}>Add Field</Button></div>
    </>
  );
}
