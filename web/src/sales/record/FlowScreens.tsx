import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ActionResult, FlowScreenView, StartPlace } from '../../../../packages/platform/src/api.js';
import type { FieldError, Json, JsonObject } from '../../../../packages/platform/src/contracts.js';
import {
  Button, Checkbox, CheckboxGroup, Combobox, DatePicker, DateTimeInput, InlineAlert, Input, RadioGroup, RichText, Section, Textarea, type FieldProps,
} from '../../ui';
import { messageOf } from '../api/client';
import { useCrm } from '../api/context';
import { Stencil } from '../ui/Stencil';
import { FLOW_LOOKUP, FlowLookup } from './FlowLookup';
import { FLOW_ADDRESS, FLOW_EMAIL, FLOW_PHONE, FLOW_UPLOAD, FlowAddress, FlowLine, FlowUpload } from './FlowParts';
import { chosenRows, FLOW_TABLE, FlowTable } from './FlowTable';

export interface ScreenField {
  readonly name: string;
  readonly fieldType: string;
  readonly fieldText?: string;
  readonly dataType?: string;
  readonly isRequired?: boolean;
  readonly helpText?: string;
  /** Of a component that is not one of the plain inputs. */
  readonly extensionName?: string;
  readonly scale?: number;
  readonly fields?: readonly ScreenField[];
  readonly inputParameters?: readonly { readonly name: string; readonly value?: Readonly<Record<string, Json>> }[];
}
interface Screen { readonly name: string; readonly label?: string; readonly fields?: readonly ScreenField[]; readonly nextOrFinishButtonLabel?: string; readonly backButtonLabel?: string; readonly showHeader?: boolean; readonly showFooter?: boolean }

export interface FlowRun {
  readonly view: FlowScreenView | null;
  readonly screen: Screen | null;
  /** Goes up with every screen the run comes to, not when one is drawn again after a refused Next or a changed answer. */
  readonly arrivals: number;
  /** Goes up each time a step is refused, also when it is refused for the same reason again. */
  readonly refusals: number;
  readonly values: JsonObject;
  readonly errors: readonly FieldError[];
  readonly problem: string | null;
  readonly busy: boolean;
  /** Something was typed or chosen that the automation has not saved. */
  readonly touched: boolean;
  readonly set: (field: ScreenField, value: Json) => void;
  readonly step: (step: 'next' | 'previous' | 'finish') => void;
  /** What is wrong with the text in a field's box while it is no value; null once it is. */
  readonly flag: (field: string, problem: string | null) => void;
  /** A field is at work, as with a file on its way: the person stays on the screen until it is done. */
  readonly hold: (field: string, on: boolean) => void;
  readonly held: boolean;
  /** The start or this step would delete or change records, and an AI program changed something in this program. Nothing of it was kept. */
  readonly question: string | null;
  /** Yes to the question. */
  readonly runNow: () => void;
  /** Back to the screen that it was asked on; null when it was asked before the first one. */
  readonly notNow: (() => void) | null;
  /** Starts from the first screen again. */
  readonly restart: () => void;
}

/** What a person changed can only show or hide other parts from these; for typed text the server is not asked again. */
const ASKS_AGAIN = new Set(['RadioButtons', 'DropdownBox', 'MultiSelectCheckboxes', 'MultiSelectPicklist']);
/** The same for components: these are chosen, not typed. */
const CHOOSERS = new Set([FLOW_LOOKUP, FLOW_UPLOAD, FLOW_TABLE]);
/** The answer holds the whole table again, so several ticks in a row ask once. */
const TABLE_WAIT_MS = 500;
const answers = (values: JsonObject): JsonObject => Object.fromEntries(Object.entries(values).map(([name, value]) => [name, chosenRows(value)]));

export const failureOf = ({ errors }: FlowScreenView): string => errors.map((e) => e.message).join(' ') || 'Something went wrong. Try again.';

/** One run of an automation with screens. `onDone` gets its result when it has ended. `place`: the button or page that starts it. */
export function useFlow(name: string, recordId: string | null, inputs: JsonObject | undefined, onDone: (result: ActionResult | null) => void, place?: StartPlace): FlowRun {
  const crm = useCrm();
  /** Each start and each screen is a form of its own (useFormCrm): Next on two screens with the same answers is two steps. */
  const [form] = useState(() => crypto.randomUUID());
  const [view, setView] = useState<FlowScreenView | null>(null);
  const [arrivals, setArrivals] = useState(0);
  const [refusals, setRefusals] = useState(0);
  const [values, setValues] = useState<JsonObject>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [question, setQuestion] = useState<FlowScreenView['question'] | null>(null);
  /** The step that the question is about. */
  const asked = useRef<'next' | 'previous' | 'finish'>('next');
  const [answered, setAnswered] = useState(0);
  /** Boxes whose text is no value: the server is not asked while there is one. */
  const [unread] = useState(() => new Map<string, string>());
  const [wrong, setWrong] = useState<FlowScreenView['errors']>([]);
  const flag = useCallback((field: string, message: string | null) => { if (message) unread.set(field, message); else unread.delete(field); }, [unread]);
  const [holding, setHolding] = useState<ReadonlySet<string>>(new Set());
  const hold = useCallback((field: string, on: boolean) => setHolding((now) => (now.has(field) === on ? now : new Set(on ? [...now, field] : [...now].filter((f) => f !== field)))), []);
  const alive = useRef(true);
  const turn = useRef(0);
  const asking = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const typed = useRef(values);
  typed.current = values;
  const done = useRef(onDone);
  done.current = onDone;

  const take = useCallback((next: FlowScreenView, typed: JsonObject = {}) => {
    if (!alive.current) return;
    setBusy(false);
    setQuestion(next.question ?? null);
    if (next.question) return undefined;
    if (next.finished) return done.current(next.result);
    // A step failed. The run is still on the screen before it, so what was typed there can be corrected and sent again.
    if (!next.screen) {
      setRefusals((n) => n + 1);
      return setProblem(failureOf(next));
    }
    setView(next);
    setValues({ ...next.values, ...typed });
    // When it comes to its last screen the automation has saved.
    if (next.isLast && next.errors.length === 0) setTouched(false);
    (next.errors.length === 0 ? setArrivals : setRefusals)((n) => n + 1);
    return undefined;
  }, []);
  const fail = useCallback((error: unknown) => {
    if (!alive.current) return;
    setBusy(false);
    setRefusals((n) => n + 1);
    setProblem(messageOf(error));
  }, []);

  const [{ round, confirmed }, setStart] = useState<{ readonly round: number; readonly confirmed?: number }>({ round: 0 });
  const restart = useCallback(() => setStart((now) => ({ round: now.round + 1 })), []);
  /** They count when it starts, also with a yes: a record that changes later must not empty the screen the person is in. */
  const given = useRef({ inputs, place });
  given.current = { inputs, place };
  useEffect(() => {
    alive.current = true;
    const mine = ++turn.current;
    setView(null);
    setTouched(false);
    setProblem(null);
    setQuestion(null);
    const { inputs: now = {}, place: from } = given.current;
    crm.forForm(`${form}:start:${round}`).flowStart(name, { recordId, inputs: now, ...(from && { place: from }), ...(confirmed !== undefined && { confirmed }) }).then((v) => { if (mine === turn.current) take(v); }, fail);
    return () => { alive.current = false; clearTimeout(asking.current); };
  }, [crm, form, name, recordId, round, confirmed, take, fail]);

  const set = (field: ScreenField, value: Json): void => {
    const next = { ...typed.current, [field.name]: value };
    typed.current = next;
    setValues(next);
    setTouched(true);
    if (!view || !(ASKS_AGAIN.has(field.fieldType) || field.dataType === 'Boolean' || CHOOSERS.has(field.extensionName ?? ''))) return;
    const mine = ++turn.current;
    clearTimeout(asking.current);
    const ask = (): void => void crm.forForm(`${form}:asked:${mine}`).flowStep(view.runId, 'refresh', answers(typed.current)).then((v) => {
      if (mine !== turn.current || !alive.current) return;
      if (!v.screen) return setProblem(failureOf(v));
      setView(v);
      setValues((now) => ({ ...v.values, ...now }));
    }, fail);
    if (field.extensionName === FLOW_TABLE) asking.current = setTimeout(ask, TABLE_WAIT_MS);
    else ask();
  };
  const step = (to: 'next' | 'previous' | 'finish', yes?: number): void => {
    if (!view || busy || holding.size > 0) return;
    asked.current = to;
    clearTimeout(asking.current);
    const refused = to === 'previous' ? [] : [...unread].map(([field, message]): FieldError => ({ field, code: 'INVALID_TYPE', message }));
    setWrong(refused);
    if (refused.length) { setRefusals((n) => n + 1); return; }
    turn.current += 1;
    setBusy(true);
    setProblem(null);
    crm.forForm(`${form}:${arrivals}:${refusals}:${answered}`).flowStep(view.runId, to, answers(values), yes).then((v) => take(v, v.errors.length ? values : {}), fail);
  };
  const runNow = (): void => {
    if (!question) return;
    if (view) step(asked.current, question.confirmed);
    else setStart((now) => ({ round: now.round + 1, confirmed: question.confirmed }));
  };
  // The same answers sent again are asked about again.
  const notNow = view && ((): void => { setQuestion(null); setAnswered((n) => n + 1); });
  return { view, screen: (view?.screen ?? null) as unknown as Screen | null, arrivals, refusals, values, errors: [...wrong, ...view?.errors ?? []], problem, busy, touched, set, flag, hold, held: holding.size > 0, step, question: question?.text ?? null, runNow, notNow, restart };
}

/** What the person is asked before the run, line by line. */
export const QuestionBox = ({ text }: { readonly text: string }) => <InlineAlert variant="warning">{text.split('\n').map((line, i) => <span key={i} className="dl-flow-line">{line}</span>)}</InlineAlert>;

export interface FlowBodyProps {
  readonly run: FlowRun;
}
export function FlowBody({ run }: FlowBodyProps) {
  const own = useRef<HTMLDivElement | null>(null);
  // Next is at the bottom, and what is wrong can be out of sight above it.
  useEffect(() => {
    if (run.refusals) own.current?.querySelector('.sf-inline-alert_error, .slds-has-error')?.scrollIntoView({ block: 'nearest' });
  }, [run.refusals]);
  if (run.question) return <QuestionBox text={run.question} />;
  if (!run.screen) return run.problem ? <InlineAlert variant="error">{run.problem}</InlineAlert> : <Stencil rows={4} />;
  const names = new Set(all(run.screen.fields).map((f) => f.name));
  const top = run.errors.filter((e) => !e.field || !names.has(e.field));
  return (
    <div ref={own} className="dl-flow dl-form">
      {run.problem && <InlineAlert variant="error">{run.problem}</InlineAlert>}
      {top.map((e) => <InlineAlert key={e.message} variant="error">{e.message}</InlineAlert>)}
      {(run.screen.fields ?? []).map((f) => <FlowField key={f.name} field={f} run={run} />)}
    </div>
  );
}
const all = (fields: readonly ScreenField[] = []): readonly ScreenField[] => fields.flatMap((f) => [f, ...all(f.fields)]);

/** A screen's footer can be switched off, and then it has no buttons. */
export const hasButtons = ({ view, screen, question }: FlowRun): boolean => Boolean(question) || (view !== null && screen !== null && screen.showFooter !== false);

export function FlowButtons({ run, before, onNotNow }: { readonly run: FlowRun; readonly before?: ReactNode; readonly onNotNow?: () => void }) {
  if (run.question) {
    const no = run.notNow ?? onNotNow;
    return <>{no && <Button disabled={run.busy} onClick={no}>Not now</Button>}<Button variant="brand" disabled={run.busy} onClick={run.runNow}>Run it</Button></>;
  }
  if (!run.view || !run.screen || !hasButtons(run)) return null;
  const { canGoBack, isLast } = run.view;
  const wait = run.busy || run.held;
  return (
    <>
      {before}
      {canGoBack && <Button disabled={wait} onClick={() => run.step('previous')}>{run.screen.backButtonLabel ?? 'Previous'}</Button>}
      <Button variant="brand" disabled={wait} onClick={() => run.step(isLast ? 'finish' : 'next')}>{run.screen.nextOrFinishButtonLabel ?? (isLast ? 'Finish' : 'Next')}</Button>
    </>
  );
}

function FlowField({ field, run }: FlowBodyProps & { readonly field: ScreenField }) {
  const { name, fieldType, dataType } = field;
  const value = run.values[name] ?? null;
  const set = (v: Json): void => run.set(field, v);
  const flag = (problem: string | null): void => run.flag(name, problem);
  const text = typeof value === 'string' ? value : value === null ? '' : String(value);
  const options = run.view?.choices[name] ?? [];
  const base: FieldProps = {
    label: plain(field.fieldText ?? ''), required: field.isRequired === true, helpText: field.helpText ? plain(field.helpText) : undefined,
    error: run.errors.find((e) => e.field === name)?.message ?? null,
  };
  const many = Array.isArray(value) ? value.map(String) : text.split(';').filter(Boolean);
  switch (fieldType) {
    case 'DisplayText': return <RichText html={field.fieldText ?? ''} className="dl-flow-text" pictures="any" />;
    case 'RadioButtons': return <RadioGroup {...base} options={options} value={text || null} onChange={set} />;
    case 'DropdownBox': return <Combobox {...base} options={options} value={text || null} onChange={set} noneOption={!base.required} />;
    case 'MultiSelectCheckboxes': case 'MultiSelectPicklist': return <CheckboxGroup {...base} options={options} value={many} onChange={(v) => set(v.join(';'))} />;
    case 'LargeTextArea': return <Textarea {...base} value={text} onChange={set} rows={4} />;
    case 'PasswordField': return <Input {...base} type="password" value={text} onChange={set} />;
    case 'RegionContainer': return <Section title={plain(field.fieldText ?? '')}><div className="dl-flow-columns">{(field.fields ?? []).map((f) => <FlowField key={f.name} field={f} run={run} />)}</div></Section>;
    case 'Region': return <div className="dl-form">{(field.fields ?? []).map((f) => <FlowField key={f.name} field={f} run={run} />)}</div>;
    case 'ComponentInstance': {
      const part = { value, error: base.error ?? null, onChange: set };
      switch (field.extensionName) {
        case FLOW_LOOKUP: return <FlowLookup {...part} />;
        case FLOW_EMAIL: return <FlowLine {...part} type="email" />;
        case FLOW_PHONE: return <FlowLine {...part} type="phone" />;
        case FLOW_ADDRESS: return <FlowAddress {...part} />;
        case FLOW_UPLOAD: return <FlowUpload {...part} onBusy={(busy) => run.hold(name, busy)} />;
        case FLOW_TABLE: return <FlowTable {...part} />;
        default: return null;
      }
    }
    case 'InputField': case 'ObjectProvided': break;
    default: return null;
  }
  switch (dataType) {
    case 'Boolean': return <Checkbox {...base} required={false} checked={value === true} onChange={set} />;
    case 'Date': return <DatePicker {...base} value={text || null} onChange={set} onProblem={flag} />;
    case 'DateTime': return <DateTimeInput {...base} value={text || null} onChange={set} onProblem={flag} />;
    case 'Number': case 'Currency': return <Input {...base} type={dataType === 'Currency' ? 'currency' : 'number'} scale={field.scale} value={typeof value === 'number' ? value : null} onChange={set} onProblem={flag} />;
    default: return <Input {...base} value={text} onChange={set} />;
  }
}

/** Labels and help texts come with the formatting of the Builder's text box. */
const plain = (html: string): string => (html.includes('<') || html.includes('&') ? new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '' : html).trim();
