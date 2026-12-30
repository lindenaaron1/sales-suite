import { useRef, useState } from 'react';
import type { DescribeView } from '../../../../packages/platform/src/api.js';
import type { FieldDef } from '../../../../packages/platform/src/contracts.js';
import { Button, ButtonIcon, Combobox, cx, DatePicker, InlineAlert, Input, inSentence, MenuButton, Popover, RadioGroup } from '../../ui';
import { fieldNamed } from '../api/context';
import { labelOf, typeOf } from '../fields/kinds';
import { filterable, filtersProblem, logicProblem, logicWith, logicWithout, OPERATOR_WORDS, operatorsOf, sameFilters, scopeWords, valueWords, type ListBody, type SavedFilter } from './body';

export interface FiltersPanelProps {
  readonly describe: DescribeView;
  readonly body: ListBody;
  /** Filters that no one changes here. */
  readonly locked: boolean;
  /** Null when the person may not change this list: only Save As is left. */
  readonly onSave: ((body: ListBody) => Promise<string | null>) | null;
  readonly onSaveAs: (body: ListBody) => void;
  readonly onClose: () => void;
  /** What is not saved yet, held by the page around the panel, so that it outlives the panel. Null when nothing was changed. */
  readonly kept?: { readonly draft: ListBody | null; readonly onDraft: (next: ListBody | null) => void };
}
type Open = { readonly kind: 'scope' } | { readonly kind: 'filter'; readonly at: number } | null;

/** The panel at the right of a list: whose records, the filters, and the logic between them. Nothing changes until Save. */
export function FiltersPanel({ describe, body, locked, onSave, onSaveAs, onClose, kept }: FiltersPanelProps) {
  const [own, setOwn] = useState<ListBody | null>(null);
  const [draft, setDraft] = kept ? [kept.draft ?? body, kept.onDraft] : [own ?? body, setOwn];
  const [open, setOpen] = useState<Open>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const filters = draft.filters ?? [];
  const logic = draft.booleanFilter ?? null;
  const changed = !sameFilters(draft, body);
  const plural = describe.labelPlural;
  const owned = describe.fields.some((f) => f.name === 'OwnerId');
  const set = (part: Partial<ListBody>): void => { setError(null); setDraft({ ...draft, ...part }); };
  const ready = (): ListBody | null => {
    const problem = filtersProblem(draft);
    setError(problem);
    return problem ? null : draft;
  };
  const save = async (): Promise<void> => {
    const next = ready();
    if (!next || !onSave) return;
    setBusy(true);
    setError(await onSave(next));
    setBusy(false);
  };
  const remove = (at: number): void => set({ filters: filters.filter((_, i) => i !== at), booleanFilter: logicWithout(logic, at + 1) });
  return (
    <aside className="dl-side-panel" aria-label="Filters">
      <div className="dl-side-head">
        {changed ? (
          <>
            <Button onClick={() => { setDraft(null); setOpen(null); setError(null); }}>Cancel</Button>
            <span className="slds-button-group" role="group">
              <Button variant="brand" disabled={busy || !onSave} onClick={() => void save()}>Save</Button>
              <MenuButton label="More save options" icon="utility:down" variant="brand" items={[{ id: 'as', label: 'Save As', onSelect: () => { const next = ready(); if (next) onSaveAs(next); } }]} />
            </span>
          </>
        ) : <><h2>Filters</h2><ButtonIcon icon="utility:close" label="Close Filters" onClick={onClose} /></>}
      </div>
      <div className="dl-side-body">
        {error && <InlineAlert variant="error">{error}</InlineAlert>}
        {changed && !onSave && <InlineAlert>You can&apos;t change this list. Use Save As to keep your own.</InlineAlert>}
        {owned && draft.filterScope !== 'RecentlyViewed' && (
          <FilterCard label="Filter by Owner" text={scopeWords(draft, plural)} open={open?.kind === 'scope'} disabled={locked} onOpen={() => setOpen({ kind: 'scope' })} onClose={() => setOpen(null)}>
            <ScopeForm plural={plural} mine={draft.filterScope === 'Mine'} onDone={(mine) => { set({ filterScope: mine ? 'Mine' : 'Everything' }); setOpen(null); }} />
          </FilterCard>
        )}
        {filters.length > 0 && <p className="dl-side-heading">{logic === null ? 'Matching all of these filters' : 'Matching these filters'}</p>}
        {filters.map((f, i) => {
          const field = fieldNamed(describe, f.field);
          return (
            <div key={`${i}`} className="dl-filter-line">
              {logic !== null && <span className="dl-filter-number">{i + 1}.</span>}
              <FilterCard isNew={!f.field || JSON.stringify(f) !== JSON.stringify(body.filters?.[i])} label={f.field ? labelOf(describe, f.field) : 'New Filter*'} text={f.field ? `${OPERATOR_WORDS[f.operation] ?? f.operation} ${valueWords(f, field)}` : ''} disabled={locked}
                open={open?.kind === 'filter' && open.at === i} onOpen={() => setOpen({ kind: 'filter', at: i })} onClose={() => setOpen(null)} onRemove={() => { setOpen(null); remove(i); }}>
                <FilterForm describe={describe} filter={f} onDone={(next) => { set({ filters: filters.map((x, n) => (n === i ? next : x)) }); setOpen(null); }} />
              </FilterCard>
            </div>
          );
        })}
        {!locked && (
          <div className="dl-side-links">
            <Button variant="base" onClick={() => { set({ filters: [...filters, { field: '', operation: 'equals', value: '' }], booleanFilter: logicWith(logic, filters.length + 1) }); setOpen({ kind: 'filter', at: filters.length }); }}>Add Filter</Button>
            <Button variant="base" onClick={() => { set({ filters: [], booleanFilter: null }); setOpen(null); }}>Remove All</Button>
          </div>
        )}
        {!locked && filters.length > 0 && (logic === null
          ? <Button variant="base" onClick={() => set({ booleanFilter: filters.map((_, i) => i + 1).join(' AND ') })}>Add Filter Logic</Button>
          : <div className="dl-filter-logic"><Input label="Filter Logic" value={logic} onChange={(booleanFilter) => set({ booleanFilter })} error={logicProblem(logic, filters.length)} /><Button variant="base" onClick={() => set({ booleanFilter: null })}>Remove</Button></div>)}
      </div>
    </aside>
  );
}

interface FilterCardProps {
  readonly label: string;
  readonly text: string;
  readonly open: boolean;
  readonly isNew?: boolean;
  readonly disabled?: boolean;
  readonly onOpen: () => void;
  readonly onClose: () => void;
  readonly onRemove?: () => void;
  readonly children: React.ReactNode;
}
function FilterCard({ label, text, open, isNew, disabled, onOpen, onClose, onRemove, children }: FilterCardProps) {
  const card = useRef<HTMLDivElement>(null);
  return (
    <div ref={card} className={cx('dl-filter-card', isNew && 'dl-filter-card_new', open && 'dl-filter-card_open')}>
      <button type="button" className="dl-filter-main" disabled={disabled} aria-expanded={open} onClick={onOpen}><span className="dl-filter-label">{label}</span><span>{text}</span></button>
      {onRemove && !disabled && <ButtonIcon icon="utility:close" size="x-small" label={`Remove filter ${label}`} onClick={onRemove} />}
      {open && <Popover open anchor={card} side="left" onClose={onClose} label={label} trapFocus size="small">{children}</Popover>}
    </div>
  );
}

function ScopeForm({ plural, mine, onDone }: { readonly plural: string; readonly mine: boolean; readonly onDone: (mine: boolean) => void }) {
  const [value, setValue] = useState(mine ? 'mine' : 'all');
  const words = inSentence(plural);
  return <div className="dl-form"><RadioGroup label="Show" value={value} onChange={setValue} options={[{ value: 'all', label: `All ${words}` }, { value: 'mine', label: `My ${words}` }]} /><div className="dl-publisher-foot"><Button variant="brand" onClick={() => onDone(value === 'mine')}>Done</Button></div></div>;
}

function FilterForm({ describe, filter, onDone }: { readonly describe: DescribeView; readonly filter: SavedFilter; readonly onDone: (filter: SavedFilter) => void }) {
  const fields = filterable(describe);
  const [next, setNext] = useState<SavedFilter>(filter.field ? filter : { ...filter, field: fields[0]?.name ?? '' });
  const field = fieldNamed(describe, next.field);
  const operators = operatorsOf(field ? typeOf(field) : 'string');
  return (
    <div className="dl-form">
      <Combobox label="Field" searchable options={fields.map((f) => ({ value: f.name, label: f.label }))} value={next.field} onChange={(name) => name && setNext({ field: name, operation: 'equals', value: typeOf(fieldNamed(describe, name)!) === 'boolean' ? true : '' })} />
      <Combobox label="Operator" options={operators.map((o) => ({ value: o, label: OPERATOR_WORDS[o] ?? o }))} value={next.operation} onChange={(o) => o && setNext({ ...next, operation: o as SavedFilter['operation'] })} />
      {field && <ValueInput field={field} value={next.value ?? ''} onChange={(value) => setNext({ ...next, value })} />}
      <div className="dl-publisher-foot"><Button variant="brand" onClick={() => onDone(next)}>Done</Button></div>
    </div>
  );
}

function ValueInput({ field, value, onChange }: { readonly field: FieldDef; readonly value: NonNullable<SavedFilter['value']>; readonly onChange: (value: NonNullable<SavedFilter['value']>) => void }) {
  const type = typeOf(field);
  const text = Array.isArray(value) ? value.join(',') : String(value);
  // Both spellings of a relative date begin with a letter: LAST_N_DAYS:7 and "last 7 days".
  const [words, setWords] = useState((type === 'date' || type === 'datetime') && /^[A-Za-z]/.test(text));
  if (type === 'boolean') return <Combobox label="Value" options={[{ value: 'true', label: 'True' }, { value: 'false', label: 'False' }]} value={text.toLowerCase() === 'false' ? 'false' : 'true'} onChange={(v) => onChange(v === 'true')} />;
  if (field.picklist?.length) {
    const chosen = Array.isArray(value) ? value.map(String) : text ? text.split(',').map((v) => v.trim()) : [];
    return <Combobox multiple label="Value" options={field.picklist.map((p) => ({ value: p.value, label: p.label }))} value={chosen} onChange={(v) => onChange(v)} />;
  }
  if ((type === 'date' || type === 'datetime') && !words) {
    return <div><DatePicker label="Value" value={/^\d{4}-\d\d-\d\d/.exec(text)?.[0] ?? null} onChange={(v) => onChange(v ?? '')} /><Button variant="base" onClick={() => setWords(true)}>Use a relative date</Button></div>;
  }
  return <Input label="Value" value={text} onChange={onChange} helpText={words ? 'For example TODAY, THIS_WEEK, LAST_N_DAYS:30' : undefined} />;
}
