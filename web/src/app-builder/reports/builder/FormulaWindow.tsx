import { useEffect, useRef, useState } from 'react';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { number, objects, text } from '../../../../../packages/platform/src/reports/body';
import { messageOf } from '../../../sales/api/client';
import { useLoad } from '../../../sales/api/context';
import { Button, Combobox, InlineAlert, Input, Modal, RadioGroup, SearchInput, Textarea, type ListOption } from '../../../ui';
import { insertAt, type FormulaFunction } from '../../objects/formula/FormulaEditor';
import { FormulaHints } from '../../objects/formula/FormulaHints';
import { useReportApi } from '../api';
import { blockIdOf, blocksOf, changePart, freeName, groupsOf, isJoined, labelOfMade, madeOf, nameOfMade, putMade, sameName } from '../model/report';
import type { Books } from './books';
import { useAskToClose, useDiffers } from '../../frame/leave';

type List = 'customDetailFormulas' | 'aggregates';
const TYPES: Readonly<Record<List, readonly ListOption[]>> = {
  aggregates: [{ value: 'number', label: 'Number' }, { value: 'currency', label: 'Currency' }, { value: 'percent', label: 'Percent' }],
  customDetailFormulas: [{ value: 'Number', label: 'Number' }, { value: 'Currency', label: 'Currency' }, { value: 'Percent', label: 'Percent' }, { value: 'Text', label: 'Text' }, { value: 'Date', label: 'Date' }, { value: 'DateTime', label: 'Date/Time' }],
};
const SUMMARIES = [['SUM', 'Sum'], ['AVG', 'Average'], ['MAX', 'Max'], ['MIN', 'Min'], ['MEDIAN', 'Median'], ['UNIQUE', 'Unique Count']] as const;
const GROUP_FUNCTIONS: readonly FormulaFunction[] = [
  { name: 'PARENTGROUPVAL', category: 'Summary', syntax: 'PARENTGROUPVAL(summary_field, grouping_level)', help: 'The value of a summary in a higher group, for example to work out the share of the whole.' },
  { name: 'PREVGROUPVAL', category: 'Summary', syntax: 'PREVGROUPVAL(summary_field, grouping_level)', help: 'The value of a summary in the group before this one.' },
];
const ALL_LEVELS = 'all';

export interface FormulaWindowProps {
  readonly body: JsonObject;
  /** The block of a joined report whose rows a row-level formula works on. */
  readonly block: number | null;
  readonly books: Books;
  readonly list: List;
  readonly item: JsonObject | null;
  readonly onApply: (item: JsonObject) => void;
  readonly onClose: () => void;
}
/** "Edit Summary-Level Formula Column" and "Edit Row-Level Formula Column". */
export function FormulaWindow({ body, block, books, list, item, onApply, onClose }: FormulaWindowProps) {
  const api = useReportApi();
  const isSummary = list === 'aggregates';
  const part = isSummary ? body : block === null ? body : blocksOf(body)[block] ?? {};
  const joined = isJoined(body);
  const groups = [...groupsOf(body, 'down').map((g) => ({ ...g, across: false })), ...groupsOf(body, 'across').map((g) => ({ ...g, across: true }))];
  const [label, setLabel] = useState(item ? labelOfMade(item) : '');
  const [description, setDescription] = useState(text(item?.['description']) ?? '');
  const [type, setType] = useState(() => TYPES[list].find((t) => sameName(t.value, text(item?.[isSummary ? 'datatype' : 'dataType'])))?.value ?? TYPES[list][0]!.value);
  const [scale, setScale] = useState<number | null>(number(item?.['scale']) ?? 2);
  const [formula, setFormula] = useState(text(item?.['calculatedFormula']) ?? '');
  const [down, setDown] = useState(text(item?.['downGroupingContext']) ?? ALL_LEVELS);
  const [across, setAcross] = useState(text(item?.['acrossGroupingContext']) ?? ALL_LEVELS);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ readonly of: string; readonly problem: string | null } | null>(null);
  const { box, insert } = useInsert(formula, setFormula);

  const made = (): JsonObject => ({
    developerName: item ? nameOfMade(item) : freeName(part, label || 'Formula', isSummary ? 'FORMULA' : 'CDF'), masterLabel: label.trim() || 'Formula', description: description.trim() || null, calculatedFormula: formula, scale: scale ?? 0,
    ...(isSummary ? { datatype: type, isActive: true, isCrossBlock: joined, downGroupingContext: down === ALL_LEVELS ? null : down, acrossGroupingContext: across === ALL_LEVELS ? null : across } : { dataType: type }),
  });
  const check = async (): Promise<string | null> => {
    setBusy(true);
    let problem: string | null;
    try {
      const one = made();
      const next = changePart(body, isSummary ? null : block, (p) => putMade(p, list, one));
      const at = madeOf(isSummary ? next : block === null ? next : blocksOf(next)[block] ?? {}, list).findIndex((m) => sameName(nameOfMade(m), nameOfMade(one)));
      const where = `${isSummary || block === null ? '' : `block[${block}].`}${list}[${at}]`;
      problem = (await api.validate('report', next)).find((p) => p.severity === 'error' && p.at?.startsWith(where))?.message ?? null;
    } catch (e) {
      problem = messageOf(e);
    }
    setAnswer({ of: formula, problem });
    setBusy(false);
    return problem;
  };
  const apply = async (): Promise<void> => {
    setTried(true);
    if (!label.trim() || !formula.trim()) return;
    if (await check() === null) onApply(made());
  };
  const shown = answer?.of === formula ? answer : null;
  const levels = (isAcross: boolean): ListOption[] => [{ value: ALL_LEVELS, label: 'All summary levels' }, { value: 'GRAND_SUMMARY', label: 'Grand summary only' }, ...groups.filter((g) => g.across === isAcross).map((g) => ({ value: g.field, label: `Group: ${books.of(null).label(g.field)}` }))];
  const { close } = useAskToClose(useDiffers(label, description, type, scale, formula, down, across), onClose);
  return (
    <Modal title={`${item ? 'Edit' : 'Add'} ${isSummary ? 'Summary-Level' : 'Row-Level'} Formula Column`} size="large" requiredNote onClose={close}
      footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={() => void apply()}>Apply</Button></>}>
      <div className="rp-formula">
        <Fields body={body} block={block} books={books} isSummary={isSummary} onInsert={insert} />
        <div className="lb-form">
          <div className="rp-pair">
            <Input label="Column Name" required value={label} maxLength={40} autoFocus error={tried && !label.trim() ? 'Complete this field.' : null} onChange={setLabel} />
            <Input label="Description" value={description} maxLength={255} onChange={setDescription} />
            <Combobox label="Formula Output Type" options={TYPES[list]} value={type} onChange={(t) => t && setType(t)} />
            {/number|currency|percent/i.test(type) ? <Input type="number" label="Decimal Points" min={0} max={18} scale={0} value={scale} onChange={setScale} /> : null}
          </div>
          <div className="lb-buttons" role="group" aria-label="Operators">{['+', '-', '*', '/', '^', '(', ')'].map((o) => <Button key={o} aria-label={`Insert ${o}`} onClick={() => insert(` ${o} `)}>{o}</Button>)}</div>
          <Textarea ref={box} label="Formula" required rows={7} value={formula} error={tried && !formula.trim() ? 'Complete this field.' : null} onChange={setFormula} />
          <FormulaHints source={formula} type={() => null} />
          <div className="lb-buttons">
            <Button disabled={busy || !formula.trim()} onClick={() => void check()}>Validate</Button>
            <span role="status">{shown && shown.problem === null ? 'Formula is valid.' : ''}</span>
          </div>
          {shown?.problem ? <InlineAlert variant="error">{shown.problem}</InlineAlert> : null}
          {isSummary && groups.length > 0 ? <RadioGroup label="Where should this formula be displayed?" options={levels(false)} value={down} onChange={setDown} /> : null}
          {isSummary && groups.some((g) => g.across) ? <RadioGroup label="Column groups" options={levels(true)} value={across} onChange={setAcross} /> : null}
        </div>
      </div>
    </Modal>
  );
}

function useInsert(value: string, onChange: (value: string) => void) {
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

interface FieldsProps { readonly body: JsonObject; readonly block: number | null; readonly books: Books; readonly isSummary: boolean; readonly onInsert: (words: string) => void }
/** The Fields and Functions lists at the left. */
function Fields({ body, block, books, isSummary, onInsert }: FieldsProps) {
  const api = useReportApi();
  const functions = useLoad('formula functions', () => api.designs.call<readonly FormulaFunction[]>('GET', '/builder/formula/functions'));
  const [find, setFind] = useState('');
  const [side, setSide] = useState<string>('fields');
  const [summary, setSummary] = useState<string>('SUM');
  const words = find.trim().toLowerCase();
  const joined = isJoined(body);
  // Every block of a joined report has names of its own: `B1#Amount:SUM`.
  const sources = joined && isSummary ? blocksOf(body).map((b, i) => ({ prefix: `${blockIdOf(b, i)}#`, name: `${blockIdOf(b, i)}: `, book: books.of(i) })) : [{ prefix: '', name: '', book: books.of(block) }];
  const fields = sources.flatMap(({ prefix, name, book }) => [
    ...(isSummary ? [{ key: `${prefix}RowCount`, label: `${name}Record Count`, insert: `${prefix}RowCount` }] : []),
    ...book.all.filter((f) => (isSummary ? f.summarizable || summary === 'UNIQUE' : f.made === null)).map((f) => ({ key: prefix + f.name, label: name + f.label, insert: isSummary ? `${prefix}${f.name}:${f.summarizable ? summary : 'UNIQUE'}` : f.name })),
  ]);
  const listed: readonly { readonly key: string; readonly label: string; readonly insert: string; readonly title?: string }[] = side === 'fields' ? fields : [...(isSummary ? GROUP_FUNCTIONS : []), ...(functions.data ?? [])].map((f) => ({ key: f.name, label: f.name, insert: f.syntax, title: `${f.syntax}\n${f.help}` }));
  return (
    <div>
      <RadioGroup label="What to insert" hideLabel look="button" options={[{ value: 'fields', label: 'Fields' }, { value: 'functions', label: 'Functions' }]} value={side} onChange={setSide} />
      <SearchInput label={`Search ${side}`} placeholder={`Search ${side}...`} value={find} onChange={setFind} />
      {isSummary && side === 'fields' ? <Combobox label="Summary" options={SUMMARIES.map(([value, label]) => ({ value, label }))} value={summary} onChange={(s) => s && setSummary(s)} /> : null}
      <ul className="rp-formula-list" aria-label={side === 'fields' ? 'Fields' : 'Functions'}>
        {listed.filter((l) => !words || l.label.toLowerCase().includes(words)).map((l) => <li key={l.key}><button type="button" title={l.title ?? l.insert} onClick={() => onInsert(l.insert)}>{l.label}</button></li>)}
      </ul>
      {functions.error && side === 'functions' ? <InlineAlert variant="error">{functions.error}</InlineAlert> : null}
    </div>
  );
}

export const madeItem = (part: JsonObject, list: 'buckets' | List, name: string | null): JsonObject | null => (name === null ? null : objects(part[list]).find((m) => sameName(nameOfMade(m), name)) ?? null);
