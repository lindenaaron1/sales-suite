import { useEffect, useRef, useState } from 'react';
import { MOST_FILES, TOO_MANY_FILES, wrongFormat } from '../../../../packages/platform/src/automation/screen-upload.js';
import type { Json, JsonObject } from '../../../../packages/platform/src/contracts.js';
import { Combobox, FileCard, FileDrop, InlineAlert, Input, Textarea, type FieldProps } from '../../ui';
import { messageOf } from '../api/client';
import { useCrm, useLoad } from '../api/context';

/** The extension names the automation engine knows these components by (`screen-parts.ts`). */
export const FLOW_EMAIL = 'flowruntime:email';
export const FLOW_PHONE = 'flowruntime:phone';
export const FLOW_ADDRESS = 'flowruntime:address';
export const FLOW_UPLOAD = 'forceContent:fileUpload';

export interface FlowPartProps {
  /** Its settings and what was filled in, as the server gives them. */
  readonly value: Json;
  readonly error: string | null;
  readonly onChange: (value: JsonObject) => void;
}
export const partOfValue = (value: Json): JsonObject => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {});
const textOf = (now: JsonObject, name: string): string => (typeof now[name] === 'string' ? now[name] : '');
const base = (now: JsonObject, label: string, error: string | null): FieldProps => ({ label, required: now['required'] === true, disabled: now['disabled'] === true, error });

/**
 * The Email and Phone components. What they hold is plain text in a box and never a link:
 * a screen of an automation is for looking and choosing.
 */
export function FlowLine({ value, error, onChange, type }: FlowPartProps & { readonly type: 'email' | 'phone' }) {
  const now = partOfValue(value);
  // A phone box puts the number in the form (555) 555-0100, which the automation's own pattern may not allow.
  const box = type === 'phone' && textOf(now, 'pattern') ? { type: 'text', inputMode: 'tel' } as const : { type };
  return <Input {...base(now, textOf(now, 'label') || (type === 'email' ? 'Email' : 'Phone'), error)} {...box} readOnly={now['readonly'] === true} placeholder={textOf(now, 'placeholder') || undefined} value={textOf(now, 'value')} onChange={(v) => onChange({ ...now, value: v })} />;
}

/** Whose states are offered while no country is chosen. */
const HOME = 'United States';

/** The Address component, with the lists of states and countries. */
export function FlowAddress({ value, error, onChange }: FlowPartProps) {
  const now = partOfValue(value);
  const crm = useCrm();
  const lists = useLoad('address lists', () => crm.addressLists()).data;
  const fixed = now['readonly'] === true;
  const required = now['required'] === true;
  /** The error is about the lines that are left out, or else about the address as a whole. */
  const missing = required && ['street', 'city', 'province', 'postalCode', 'country'].some((name) => !textOf(now, name));
  const about = (name: string, label: string): FieldProps => base(now, label, missing && !textOf(now, name) ? error : null);
  const line = (name: string, label: string) => ({ ...about(name, label), value: textOf(now, name), readOnly: fixed, onChange: (v: string) => onChange({ ...now, [name]: v }) });
  const chosen = (name: string, label: string, names: readonly string[]) => {
    if (!names.length || fixed) return <Input {...line(name, label)} />;
    const held = textOf(now, name) || null;
    const options = (held && !names.includes(held) ? [...names, held] : names).map((n) => ({ value: n, label: n }));
    return <Combobox {...about(name, label)} searchable noneOption options={options} value={held} onChange={(v) => onChange({ ...now, [name]: v })} />;
  };
  return (
    <fieldset className="dl-compound dl-compound_address"><legend>{required && <abbr className="slds-required" title="required">* </abbr>}{textOf(now, 'addressLabel') || 'Address'}</legend>
      {error !== null && !missing && <InlineAlert variant="error">{error}</InlineAlert>}
      <Textarea {...line('street', 'Street')} rows={2} />
      <div className="dl-pair"><Input {...line('city', 'City')} />{chosen('province', 'State/Province', (lists?.states ?? []).filter((s) => s.country === (textOf(now, 'country') || HOME)).map((s) => s.name))}</div>
      <div className="dl-pair"><Input {...line('postalCode', 'Zip/Postal Code')} />{chosen('country', 'Country', lists?.countries ?? [])}</div>
    </fieldset>
  );
}

const listOf = (now: JsonObject, name: string): readonly string[] => (Array.isArray(now[name]) ? now[name].map(String) : []);

/** The files that may be uploaded beside those there are, and why the others may not. A kept file that Next refuses would hold the person up. */
export function filesToAdd<F extends { readonly name: string }>(files: readonly F[], already: number, accept: string): { readonly good: readonly F[]; readonly problem: string | null } {
  const wrong = files.map((f) => wrongFormat(f.name, accept)).filter((p) => p !== null);
  const good = files.filter((f) => wrongFormat(f.name, accept) === null);
  return already + good.length > MOST_FILES ? { good: [], problem: TOO_MANY_FILES } : { good, problem: wrong.join(' ') || null };
}

/** The File Upload component. A file is kept as soon as it is chosen; Next only tells the automation which ones there are. */
export function FlowUpload({ value, error, onChange, onBusy }: FlowPartProps & { readonly onBusy: (busy: boolean) => void }) {
  const now = partOfValue(value);
  const crm = useCrm();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Other answers can change while a file is on its way.
  const latest = useRef({ onChange, onBusy });
  latest.current = { onChange, onBusy };
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; latest.current.onBusy(false); };
  }, []);
  const many = now['multiple'] === true;
  const [ids, names] = [listOf(now, 'contentDocIds'), listOf(now, 'uploadedFileNames')];
  const label = textOf(now, 'label') || 'Upload Files';
  const add = async (files: readonly File[]): Promise<void> => {
    const { good, problem: refused } = filesToAdd(files, many ? ids.length : 0, textOf(now, 'accept'));
    setProblem(refused);
    if (good.length === 0) return;
    setBusy(true);
    onBusy(true);
    let done = { ids: many ? ids : [], names: many ? names : [] };
    try {
      for (const file of good) {
        const kept = await crm.upload(textOf(now, 'recordId') || null, file);
        // The person went on to another screen.
        if (!alive.current) return;
        done = { ids: [...done.ids, kept.documentId], names: [...done.names, kept.name] };
        latest.current.onChange({ ...now, contentDocIds: [...done.ids], uploadedFileNames: [...done.names] });
      }
    } catch (failed) {
      if (alive.current) setProblem([refused, messageOf(failed)].filter(Boolean).join(' '));
    } finally {
      if (alive.current) { setBusy(false); latest.current.onBusy(false); }
    }
  };
  const takeOff = (at: number): void => {
    setProblem(null);
    onChange({ ...now, contentDocIds: ids.filter((_, i) => i !== at), uploadedFileNames: names.filter((_, i) => i !== at) });
  };
  const rehearsal = now['rehearsal'] === true;
  const fixed = busy || now['disabled'] === true;
  const wrong = problem ?? error;
  return (
    <div role="group" aria-label={label} className={wrong ? 'slds-form-element slds-has-error' : 'slds-form-element'}>
      <span className="slds-form-element__label">{now['required'] === true && <abbr className="slds-required" title="required">* </abbr>}{label}</span>
      <FileDrop multiple={many} accept={textOf(now, 'accept') || undefined} disabled={fixed || rehearsal} onFiles={(files) => void add(files)} />
      {rehearsal && <p className="slds-text-color_weak">An uploaded file can&apos;t be rolled back, so nothing can be uploaded in rollback mode.</p>}
      {busy && <p role="status">Uploading...</p>}
      {names.map((name, i) => <FileCard key={ids[i] ?? `${name} ${i}`} name={name} {...(!fixed && { onRemove: () => takeOff(i) })} />)}
      {wrong && <div className="slds-form-element__help" role="alert">{wrong}</div>}
    </div>
  );
}
