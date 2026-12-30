import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Combobox, InlineAlert, MenuButton, SearchInput, Tabs, Textarea } from '../../../ui';
import { messageOf } from '../../api/client';
import type { FieldType } from '../../engine';
import { useApi, useDescribe, useLoad } from '../../frame/context';
import { FormulaHints } from './FormulaHints';
import { InsertField } from './InsertField';

export interface FormulaFunction { readonly name: string; readonly category: string; readonly syntax: string; readonly help: string }
export interface CheckAnswer { readonly ok: boolean; readonly message: string; readonly position: number | null }

const OPERATORS: readonly (readonly [sign: string, words: string])[] = [
  ['+', 'Add'], ['-', 'Subtract'], ['*', 'Multiply'], ['/', 'Divide'], ['^', 'Power, after * and /'], ['(', 'Open Parenthesis'], [')', 'Close Parenthesis'], ['&', 'Concatenate'], ['=', 'Equal'], ['<>', 'Not Equal'],
  ['<', 'Less Than'], ['>', 'Greater Than'], ['<=', 'Less Than or Equal'], ['>=', 'Greater Than or Equal'], ['&&', 'And'], ['||', 'Or'],
];
const ALL = 'All Function Categories';

/** Puts words where the cursor is, or in place of what is selected; the cursor lands after them. */
export function insertAt(text: string, start: number, end: number, words: string): { readonly text: string; readonly cursor: number } {
  return { text: `${text.slice(0, start)}${words}${text.slice(end)}`, cursor: start + words.length };
}

/** "Line 2, column 5", which is easier to find than a position. */
export function placeIn(text: string, position: number): string {
  const lines = text.slice(0, position).split('\n');
  return `Line ${lines.length}, column ${lines.at(-1)!.length + 1}`;
}

export interface FormulaEditorProps {
  readonly label: string;
  readonly object: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** What the formula has to give. */
  readonly resultType: FieldType;
  readonly kind?: 'formulaField' | 'validationRule' | 'defaultValue';
  readonly blankAsZero?: boolean;
  /** The field's own name: a formula can't use itself. */
  readonly own?: string;
  readonly disabled?: boolean;
  readonly error?: string | null;
  readonly required?: boolean;
  readonly rows?: number;
  /** "Simple Formula" has no function list. Off for validation rules. */
  readonly simple?: boolean;
}

/** The formula editor: insert a field, an operator or a function, and Check Syntax on the server. */
export function FormulaEditor({ label, object, value, onChange, resultType, kind = 'formulaField', blankAsZero = false, own, disabled = false, error, required, rows = 10, simple = kind === 'formulaField' }: FormulaEditorProps) {
  const api = useApi();
  const fields = useDescribe(object)?.fields;
  const field = (path: string) => fields?.find((f) => f.name.toLowerCase() === path.toLowerCase());
  const box = useRef<HTMLTextAreaElement | null>(null);
  const cursor = useRef<number | null>(null);
  const [mode, setMode] = useState('advanced');
  const [choosing, setChoosing] = useState(false);
  const [answer, setAnswer] = useState<(CheckAnswer & { readonly of: string }) | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (cursor.current === null) return;
    box.current?.focus();
    box.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  }, [value]);
  const insert = (words: string): void => {
    const at = box.current;
    const next = insertAt(value, at?.selectionStart ?? value.length, at?.selectionEnd ?? value.length, words);
    cursor.current = next.cursor;
    onChange(next.text);
  };
  const check = async (): Promise<void> => {
    setChecking(true);
    try {
      setAnswer({ ...await api.call<CheckAnswer>('POST', '/builder/formula/check', { object, source: value, kind, resultType, blankAsZero, ...(own && { own }) }), of: value });
    } catch (e) {
      setAnswer({ ok: false, message: messageOf(e), position: null, of: value });
    }
    setChecking(false);
  };
  const show = (position: number): void => { box.current?.focus(); box.current?.setSelectionRange(position, Math.min(value.length, position + 1)); };

  const editor = (
    <div className={mode === 'advanced' ? 'ob-formula' : 'ob-formula ob-formula_simple'}>
      <div>
        {disabled ? null : (
          <div className="ob-buttons">
            <Button onClick={() => setChoosing(true)}>Insert Field</Button>
            <MenuButton label="Insert Operator" align="start" items={OPERATORS.map(([sign, words]) => ({ id: sign, label: `${sign}  ${words}`, onSelect: () => insert(kind === 'defaultValue' || sign === '(' || sign === ')' ? sign : ` ${sign} `) }))} />
          </div>
        )}
        <Textarea ref={box} className="ob-formula-text" label={label} required={required} error={error} rows={rows} readOnly={disabled} value={value} onChange={onChange} />
        {disabled ? null : <FormulaHints source={value} type={(path) => { const f = field(path); return f ? f.resultType ?? f.type : null; }} choice={kind === 'validationRule' ? { summary: (path) => field(path)?.type === 'rollup' } : {}} />}
        {disabled ? null : (
          <div className="ob-check">
            <Button disabled={checking || !value.trim()} onClick={() => void check()}>Check Syntax</Button>
            <div role="status">
              {answer && answer.of === value ? (
                <span className={answer.ok ? 'ob-good' : 'ob-bad'}>{answer.message}{answer.position !== null ? <> <Button variant="base" onClick={() => show(answer.position!)}>{placeIn(value, answer.position)}</Button></> : null}</span>
              ) : null}
            </div>
          </div>
        )}
      </div>
      {mode === 'advanced' && !disabled ? <Functions onInsert={insert} /> : null}
      {choosing ? <InsertField object={object} onClose={() => setChoosing(false)} onInsert={(path) => { setChoosing(false); insert(path); }} /> : null}
    </div>
  );
  if (!simple || disabled) return editor;
  return <Tabs label="Kind of editor" value={mode} onChange={setMode} tabs={[{ id: 'simple', label: 'Simple Formula', content: mode === 'simple' ? editor : null }, { id: 'advanced', label: 'Advanced Formula', content: mode === 'advanced' ? editor : null }]} />;
}

function Functions({ onInsert }: { readonly onInsert: (words: string) => void }) {
  const api = useApi();
  const all = useLoad('formula functions', () => api.call<readonly FormulaFunction[]>('GET', '/builder/formula/functions'));
  const [category, setCategory] = useState(ALL);
  const [find, setFind] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const categories = useMemo(() => [ALL, ...[...new Set((all.data ?? []).map((f) => f.category))].sort()], [all.data]);
  const words = find.trim().toLowerCase();
  const shown = (all.data ?? []).filter((f) => (category === ALL || f.category === category) && (!words || f.name.toLowerCase().includes(words))).sort((a, b) => a.name.localeCompare(b.name));
  const about = shown.find((f) => f.name === chosen);
  const list = useRef<HTMLSelectElement | null>(null);
  // With nothing chosen the browser marks the first line by itself, and a click on a marked line is no change.
  useEffect(() => { if (!about && list.current) list.current.selectedIndex = -1; });
  return (
    <section className="ob-functions" aria-label="Functions">
      <h4 className="lb-group">Functions</h4>
      <Combobox label="Function category" hideLabel options={categories.map((c) => ({ value: c, label: c }))} value={category} onChange={(c) => setCategory(c ?? ALL)} />
      <SearchInput label="Search functions" placeholder="Search functions..." value={find} onChange={setFind} />
      {all.error ? <InlineAlert variant="error">{all.error}</InlineAlert> : null}
      <select ref={list} size={8} aria-label="Functions" className="ob-list-box" value={about?.name ?? ''} onChange={(e) => setChosen(e.target.value)} onDoubleClick={() => about && onInsert(about.syntax)}
        onKeyDown={(e) => { if (e.key === 'Enter' && about) { e.preventDefault(); onInsert(about.syntax); } }}>
        {shown.map((f) => <option key={f.name} value={f.name}>{f.name}</option>)}
      </select>
      <Button disabled={!about} onClick={() => about && onInsert(about.syntax)}>Insert Selected Function</Button>
      {about ? <div className="ob-function-help" aria-live="polite"><strong>{about.syntax}</strong><p>{about.help}</p></div> : null}
    </section>
  );
}
