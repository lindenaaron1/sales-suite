import { useRef, useState } from 'react';
import { Button, ButtonIcon, Checkbox, Combobox, Icon, InlineAlert, Input, Modal, RadioGroup, SortableList, Textarea } from '../../../ui';
import type { DesignUse } from '../../api/client';
import { UsesList } from '../../designs/windows';
import { linesLeftOut, newKey, pickRow, rowsFromLines, sortedRows, withDefault, type PickRow } from './draft';
import { useAskToClose, useDiffers } from '../../frame/leave';

export interface PicklistValuesProps {
  readonly rows: readonly PickRow[];
  readonly onChange: (rows: readonly PickRow[]) => void;
  readonly sorted: boolean;
  readonly onSorted: (sorted: boolean) => void;
  readonly error?: string | null;
  readonly disabled?: boolean;
  /** Values that records may already hold. */
  readonly saved?: ReadonlySet<string>;
  /** What else a value says, such as "this stage closes the opportunity". */
  readonly means?: readonly Meaning[];
  /** Why the values can't be changed, when they can't. */
  readonly why?: string | null;
  readonly locks?: ReadonlyMap<string, ValueLock>;
  /** The designs that name a value. They go on naming it when it is switched off or deleted. */
  readonly usesOf?: (value: string) => Promise<readonly DesignUse[]>;
}

/** `whole`: nothing of the value can change; otherwise it only can't be deleted. */
export interface ValueLock { readonly reason: string; readonly whole: boolean }
const NO_LOCKS: ReadonlyMap<string, ValueLock> = new Map();

export type Meaning = 'closed' | 'won' | 'probability' | 'forecastCategory' | 'converted' | 'responded';
/** What the program does with the values of these fields goes by these settings. */
export const meaningsOf = (object: string, field: string): readonly Meaning[] => MEANINGS[`${object}.${field}`] ?? [];
const MEANINGS: Readonly<Record<string, readonly Meaning[]>> = {
  'Opportunity.StageName': ['closed', 'won', 'probability', 'forecastCategory'], 'Task.Status': ['closed'], 'Lead.Status': ['converted'], 'CampaignMember.Status': ['responded'],
};
const TICKS: Readonly<Record<Exclude<Meaning, 'probability' | 'forecastCategory'>, string>> = { closed: 'Closed', won: 'Won', converted: 'A converted lead can get it', responded: 'Responded' };
const FORECASTS = ['Pipeline', 'Best Case', 'Commit', 'Closed', 'Omitted'];
const wordsOf = ({ rest }: PickRow, means: readonly Meaning[]): string =>
  means.flatMap((m) => (m === 'probability' ? (typeof rest[m] === 'number' ? [`${rest[m]}%`] : []) : m === 'forecastCategory' ? [] : rest[m] === true ? [TICKS[m]] : [])).join(' · ');

/** The values of a picklist, in order: add, rename, reorder by dragging, choose the default, switch off, delete. */
export function PicklistValues({ rows, onChange, sorted, onSorted, error, disabled = false, saved = new Set(), means = [], why = null, locks = NO_LOCKS, usesOf }: PicklistValuesProps) {
  const [open, setOpen] = useState<'one' | 'many' | PickRow | null>(null);
  const [off, setOff] = useState<{ readonly row: PickRow; readonly uses: readonly DesignUse[] } | null>(null);
  const [asked, setAsked] = useState<{ readonly row: PickRow; readonly uses: readonly DesignUse[] } | null>(null);
  // Something else can be changed while the server says who uses a value.
  const now = useRef({ rows, sorted });
  now.current = { rows, sorted };
  const put = (next: readonly PickRow[]): void => onChange(now.current.sorted ? sortedRows(next) : next);
  const setActive = ({ key }: PickRow, active: boolean): void => put(now.current.rows.map((r) => (r.key === key ? { ...r, active, isDefault: active && r.isDefault } : r)));
  // When the server can't say, the window opens without the list of uses: nothing is saved yet.
  const usedBy = async (row: PickRow): Promise<readonly DesignUse[]> => (usesOf && saved.has(row.value) ? usesOf(row.value).catch(() => []) : []);
  const toggle = async (row: PickRow): Promise<void> => {
    const uses = row.active ? await usedBy(row) : [];
    if (uses.length > 0) setOff({ row, uses });
    else setActive(row, !row.active);
  };
  const drop = (row: PickRow): void => { onChange(rows.filter((r) => r.key !== row.key)); setAsked(null); };
  return (
    <section className="ob-values" aria-label="Values">
      <div className="ob-card-head">
        <h4 className="lb-group">Values</h4>
        {disabled ? null : <div className="ob-buttons"><Button onClick={() => setOpen('one')}>New</Button><Button onClick={() => setOpen('many')}>Add Several</Button><Button disabled={rows.length < 2 || sorted} onClick={() => onChange(sortedRows(rows))}>Sort</Button></div>}
      </div>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      {why ? <InlineAlert variant="info">These values can't be changed here. {why}</InlineAlert> : null}
      <Checkbox label="Display values alphabetically, not in the order entered" disabled={disabled} checked={sorted} onChange={(on) => { onSorted(on); if (on) onChange(sortedRows(rows)); }} />
      {rows.length === 0 ? <p className="lb-weak">No values yet.</p> : (
        <SortableList label="Values, in order" className="ob-value-rows" items={rows} itemId={(r) => r.key} itemLabel={(r) => r.label} onReorder={(next) => { onSorted(false); onChange(next); }}
          render={(r, drag) => (
            <li key={r.key} {...drag.itemProps} className={r.active ? 'ob-value' : 'ob-value ob-value_off'}>
              {disabled ? null : <span {...drag.handleProps} data-dnd-handle className="ob-grip"><Icon name="utility:drag_and_drop" size="xx-small" /></span>}
              <span className="ob-value-label">{r.label}{r.value === r.label ? null : <span className="lb-weak"> {r.value}</span>}</span>
              {wordsOf(r, means) ? <span className="lb-weak">{wordsOf(r, means)}</span> : null}
              {r.isDefault ? <span className="lb-weak">Default</span> : null}
              {r.active ? null : <span className="lb-weak">Inactive</span>}
              {locks.has(r.value) && !disabled ? <span className="lb-weak"><Icon name="utility:lock" size="xx-small" title={locks.get(r.value)!.reason} />{locks.get(r.value)!.whole ? ` ${locks.get(r.value)!.reason}` : null}</span> : null}
              {disabled || locks.get(r.value)?.whole ? null : (
                <span className="ob-buttons">
                  <Button variant="base" aria-label={`Edit ${r.label}`} onClick={() => setOpen(r)}>Edit</Button>
                  <Button variant="base" aria-label={`${r.active ? 'Deactivate' : 'Activate'} ${r.label}`} onClick={() => void toggle(r)}>{r.active ? 'Deactivate' : 'Activate'}</Button>
                  <ButtonIcon icon="utility:delete" size="small" disabled={locks.has(r.value)} label={`Delete ${r.label}`} onClick={() => void (saved.has(r.value) ? usedBy(r).then((uses) => setAsked({ row: r, uses })) : drop(r))} />
                </span>
              )}
            </li>
          )} />
      )}
      {open === 'many' ? <SeveralWindow there={rows} onClose={() => setOpen(null)} onAdd={(more) => { put([...rows, ...more]); setOpen(null); }} /> : null}
      {open !== null && open !== 'many' ? (
        <ValueWindow means={means} row={open === 'one' ? null : open} taken={rows} valueLocked={open !== 'one' && saved.has(open.value)} onClose={() => setOpen(null)}
          onSave={(row) => { const next = open === 'one' ? [...rows, row] : rows.map((r) => (r.key === row.key ? row : r)); put(row.isDefault ? withDefault(next, row.key) : next); setOpen(null); }} />
      ) : null}
      {off ? (
        <Modal title={`Deactivate "${off.row.label}"`} onClose={() => setOff(null)} footer={<><Button onClick={() => setOff(null)}>Cancel</Button><Button variant="brand" onClick={() => { setActive(off.row, false); setOff(null); }}>Deactivate</Button></>}>
          <p>These go on using this value after it is switched off. Change them too, or they may give a record a value that nobody can choose any more.</p>
          <UsesList uses={off.uses} />
        </Modal>
      ) : null}
      {asked ? (
        <Modal title="Delete Picklist Value" onClose={() => setAsked(null)} footer={<><Button onClick={() => setAsked(null)}>Cancel</Button><Button onClick={() => drop(asked.row)}>Delete</Button><Button variant="brand" onClick={() => { const { row } = asked; setAsked(null); if (row.active) void toggle(row); }}>Deactivate</Button></>}>
          <p>Records may already have the value "{asked.row.label}".</p>
          {asked.uses.length > 0 ? <><p>These use it too. Change them, or they may give a record a value that nobody can choose any more.</p><UsesList uses={asked.uses} /></> : null}
          <p>Deactivate it, and those records keep it but nobody can choose it any more. Delete it, and it also leaves this list; records that have it keep the old words until someone changes them.</p>
        </Modal>
      ) : null}
    </section>
  );
}

interface ValueWindowProps {
  readonly row: PickRow | null;
  readonly taken: readonly PickRow[];
  readonly means: readonly Meaning[];
  /** Records and formulas hold the API name, so it stays once it has been saved. */
  readonly valueLocked: boolean;
  readonly onClose: () => void;
  readonly onSave: (row: PickRow) => void;
}
function ValueWindow({ row, taken, means, valueLocked, onClose, onSave }: ValueWindowProps) {
  const [r, setR] = useState<PickRow>(row ?? { ...pickRow(''), key: newKey() });
  const [own, setOwn] = useState(row !== null && row.value !== row.label);
  const [tried, setTried] = useState(false);
  const twice = taken.some((t) => t.key !== r.key && t.value.toLowerCase() === r.value.trim().toLowerCase());
  const say = (name: Meaning, value: boolean | number | string | null): void => setR(({ rest: { [name]: _, ...others }, ...now }) => ({ ...now, rest: value === null || value === false ? others : { ...others, [name]: value } }));
  const [chance, setChance] = useState(typeof r.rest['probability'] === 'number' ? String(r.rest['probability']) : '');
  const wrongChance = chance.trim() !== '' && !(Number.isInteger(Number(chance)) && Number(chance) >= 0 && Number(chance) <= 100);
  const save = (): void => { setTried(true); if (r.label.trim() && r.value.trim() && !twice && !wrongChance) onSave({ ...r, label: r.label.trim(), value: r.value.trim() }); };
  const { close } = useAskToClose(useDiffers(r, chance), onClose);
  return (
    <Modal title={row ? 'Edit Picklist Value' : 'New Picklist Value'} requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" onClick={save}>Save</Button></>}>
      <div className="lb-form">
        <Input label="Label" required autoFocus maxLength={255} value={r.label} error={tried && !r.label.trim() ? 'Complete this field.' : null} onChange={(label) => setR({ ...r, label, ...(!own && !valueLocked && { value: label }) })} />
        <Input label="API Name" required maxLength={255} disabled={valueLocked} hint={valueLocked ? 'Records and formulas hold this name, so it stays.' : undefined} value={r.value} error={tried && !r.value.trim() ? 'Complete this field.' : twice ? 'This value is in the list already.' : null}
          onChange={(value) => { setOwn(value !== ''); setR({ ...r, value }); }} />
        <Checkbox label="Make this value the default for the field" checked={r.isDefault} onChange={(isDefault) => setR({ ...r, isDefault })} />
        {means.map((m) => {
          if (m === 'probability') return <Input key={m} label="Probability (%)" value={chance} error={tried && wrongChance ? 'Type a whole number from 0 to 100.' : null} onChange={(typed) => { setChance(typed); say(m, typed.trim() === '' || Number.isNaN(Number(typed)) ? null : Number(typed)); }} />;
          if (m === 'forecastCategory') return <Combobox key={m} label="Forecast Category" options={FORECASTS.map((f) => ({ value: f, label: f }))} value={typeof r.rest[m] === 'string' ? r.rest[m] : null} onChange={(f) => say(m, f)} />;
          return m === 'won' && r.rest['closed'] !== true ? null : <Checkbox key={m} label={TICKS[m]} checked={r.rest[m] === true} onChange={(on) => { say(m, on); if (m === 'closed' && !on) say('won', false); }} />;
        })}
      </div>
    </Modal>
  );
}

const LeftOut = ({ lines }: { readonly lines: readonly string[] }) => <p className="lb-weak" role="status">{lines.length ? `Left out, because the list has it already: ${lines.join(', ')}` : ''}</p>;

function SeveralWindow({ there, onClose, onAdd }: { readonly there: readonly PickRow[]; readonly onClose: () => void; readonly onAdd: (rows: readonly PickRow[]) => void }) {
  const [text, setText] = useState('');
  const rows = rowsFromLines(text, there);
  const { close } = useAskToClose(text.trim() !== '', onClose);
  return (
    <Modal title="Add Picklist Values" onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={rows.length === 0} onClick={() => onAdd(rows)}>Save</Button></>}>
      <Textarea label="Values" autoFocus rows={10} hint="Add one or more picklist values. Each value should be on its own line." value={text} onChange={setText} />
      <LeftOut lines={linesLeftOut(text, there)} />
    </Modal>
  );
}

/** The wizard's shorter way: one box with a value on each line. */
export function PicklistLines({ rows, onChange, sorted, onSorted, error }: PicklistValuesProps) {
  const [text, setText] = useState(rows.map((r) => r.label).join('\n'));
  const [first, setFirst] = useState(rows[0]?.isDefault ?? false);
  const read = (from: string, useFirst: boolean, inOrder: boolean): void => {
    const next = rowsFromLines(from);
    const shown = inOrder ? sortedRows(next) : next;
    onChange(withDefault(shown, useFirst ? shown[0]?.key ?? null : null));
  };
  return (
    <>
      <Textarea label="Enter values, with each value separated by a new line" required rows={8} error={error} value={text} onChange={(t) => { setText(t); read(t, first, sorted); }} />
      <LeftOut lines={linesLeftOut(text)} />
      <Checkbox label="Display values alphabetically, not in the order entered" checked={sorted} onChange={(on) => { onSorted(on); read(text, first, on); }} />
      <Checkbox label="Use first value as default value" checked={first} onChange={(on) => { setFirst(on); read(text, on, sorted); }} />
    </>
  );
}

export const ValuesFrom = ({ value, onChange, disabled }: { readonly value: 'own' | 'global'; readonly onChange: (v: 'own' | 'global') => void; readonly disabled?: boolean }) => (
  <RadioGroup label="Values" disabled={disabled} value={value} onChange={onChange} options={[{ value: 'global', label: 'Use global picklist value set' }, { value: 'own', label: 'Enter values, with each value separated by a new line' }]} />
);
