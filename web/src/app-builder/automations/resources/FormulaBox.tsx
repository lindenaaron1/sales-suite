import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Combobox, Textarea } from '../../../ui';
import { messageOf } from '../../api/client';
import type { DesignProblem, JsonObject } from '../../engine';
import { useApi } from '../../frame/context';
import { insertAt } from '../../objects/formula/FormulaEditor';
import { FormulaHints } from '../../objects/formula/FormulaHints';
import { useEditor } from '../editor/context';
import { FUNCTION_CATALOG } from '../flow';
import { addNode } from '../model/body';
import { ReferenceInput } from './ValueInput';

/** The formula goes to the server as a resource of its own, so its problems come back under this name. */
const PROBE = 'Syntax_Check_of_this_formula';

export interface FormulaBoxProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** The data type of what the formula has to give. */
  readonly dataType: string;
  readonly disabled?: boolean;
  readonly required?: boolean;
  readonly error?: string | null;
  readonly rows?: number;
}

/** A formula of an automation: insert a resource or a function, and Check Syntax on the server. */
export function FormulaBox({ label, value, onChange, dataType, disabled = false, required, error, rows = 6 }: FormulaBoxProps) {
  const api = useApi();
  const { name, body, state, scope } = useEditor();
  const [answer, setAnswer] = useState<{ readonly of: string; readonly problems: readonly string[] } | null>(null);
  const [checking, setChecking] = useState(false);
  const { box, insert } = useInsert(value, onChange);

  const check = async (): Promise<void> => {
    setChecking(true);
    const probe: JsonObject = { name: PROBE, dataType, expression: value, ...(['Number', 'Currency'].includes(dataType) && { scale: 2 }) };
    try {
      const found = await api.call<readonly DesignProblem[]>('POST', '/builder/flows/validate', { name, label: state.now.label, body: addNode(body, { kind: 'formulas', node: probe }) });
      setAnswer({ of: value, problems: found.filter((p) => p.at === PROBE).map((p) => p.message) });
    } catch (e) {
      setAnswer({ of: value, problems: [messageOf(e)] });
    }
    setChecking(false);
  };
  const functions = useMemo(() => FUNCTION_CATALOG.map((f) => ({ value: f.syntax, label: f.name, description: f.help, group: f.category })).sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label)), []);
  const said = answer?.of === value ? answer : null;
  return (
    <div className="fb-formula">
      {disabled ? null : (
        <div className="fb-formula-tools">
          <ReferenceInput label="Insert a resource" hideLabel placeholder="Insert a resource..." value="" onChange={(path) => { if (path) insert(`{!${path}}`); }} />
          <Combobox label="Insert a function" hideLabel searchable placeholder="Insert a function..." options={functions} value={null} onChange={(v) => { if (v) insert(v); }} />
        </div>
      )}
      <Textarea ref={box} className="fb-code" label={label} required={required} error={error} rows={rows} readOnly={disabled} value={value} onChange={onChange} />
      {disabled ? null : <FormulaHints source={value} type={(path) => { const t = scope.typeOf(path).type; return t === 'record' || t === 'any' ? null : t; }} choice={{ automation: dataType !== 'Boolean' }} />}
      {disabled ? null : (
        <div className="lb-buttons">
          <Button disabled={checking || !value.trim()} onClick={() => void check()}>Check Syntax</Button>
          <span role="status" className={said?.problems.length ? 'fb-bad' : 'fb-good'}>{said ? said.problems.join(' ') || 'No syntax errors in this formula.' : ''}</span>
        </div>
      )}
    </div>
  );
}

/** Puts words where the cursor stands in a text box, and the cursor behind them. */
export function useInsert(value: string, onChange: (value: string) => void) {
  const box = useRef<HTMLTextAreaElement | null>(null);
  const cursor = useRef<number | null>(null);
  useEffect(() => {
    if (cursor.current === null) return;
    box.current?.focus();
    box.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  }, [value]);
  const insert = (words: string): void => {
    const next = insertAt(value, box.current?.selectionStart ?? value.length, box.current?.selectionEnd ?? value.length, words);
    cursor.current = next.cursor;
    onChange(next.text);
  };
  return { box, insert };
}

interface MergeTextProps extends Pick<FormulaBoxProps, 'label' | 'value' | 'onChange' | 'disabled' | 'required' | 'error' | 'rows'> {}
/** Words with resources in them: `Call {!Get_Lead.Company}`. */
export function MergeText({ label, value, onChange, disabled = false, required, error, rows = 4 }: MergeTextProps) {
  const { box, insert } = useInsert(value, onChange);
  return (
    <div className="fb-formula">
      {disabled ? null : <ReferenceInput label={`Insert a resource into ${label}`} hideLabel placeholder="Insert a resource..." value="" onChange={(path) => { if (path) insert(`{!${path}}`); }} />}
      <Textarea ref={box} label={label} required={required} error={error} rows={rows} readOnly={disabled} value={value} onChange={onChange} />
    </div>
  );
}
