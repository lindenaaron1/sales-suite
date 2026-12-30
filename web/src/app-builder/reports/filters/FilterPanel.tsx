import { useState } from 'react';
import type { DesignProblem } from '../../../../../packages/platform/src/api';
import type { FieldType, JsonObject } from '../../../../../packages/platform/src/contracts';
import { number, text } from '../../../../../packages/platform/src/reports/body';
import { useSession } from '../../../sales/api/context';
import { ButtonIcon, Combobox,Input, MenuButton, Textarea, type MenuEntry } from '../../../ui';
import { everyRow, filterLogicProblem, startRow } from '../../objects/filters/rows';
import type { FieldBook } from '../model/fields';
import { criteriaOf, crossFiltersOf, kindOf, logicOf, MOST, put, putCriterion, putCrossFilter, readEntry, removeCriterion, removeCrossFilter, setLogic, setTimeFrame, timeFrameOf, type CriterionEntry } from '../model/report';
import { crossWords, entryWords, scopeWords, timeWords } from '../model/words';
import { CrossFilterWindow } from './CrossFilterWindow';
import { CriterionEditor, ScopeEditor, TimeEditor } from './editors';
import { FilterCard } from './FilterCard';

export interface FilterPanelProps {
  readonly body: JsonObject;
  readonly book: FieldBook;
  readonly onChange: (body: JsonObject) => void;
  /** A run report: its filters can be changed for this look, none added or taken away. */
  readonly onlyValues?: boolean;
  readonly problems?: readonly DesignProblem[];
  /** Where this part stands in the whole body: `block[0].`. */
  readonly path?: string;
}

/** The Filters tab of the report builder, and the panel behind the funnel of a run report. */
export function FilterPanel({ body, book, onChange, onlyValues = false, problems = [], path = '' }: FilterPanelProps) {
  const { objects } = useSession();
  const [adding, setAdding] = useState<CriterionEntry | null>(null);
  const [cross, setCross] = useState<number | 'new' | null>(null);
  const [limiting, setLimiting] = useState(false);
  const base = objects.find((o) => o.name === book.type?.baseObject);
  const plural = base?.labelPlural ?? 'Records';
  const criteria = criteriaOf(body);
  const crosses = crossFiltersOf(body);
  const logic = logicOf(body);
  const time = timeFrameOf(body);
  const limit = number(body['rowLimit']);
  const wrong = (at: string): string | null => problems.find((p) => p.severity === 'error' && p.at === `${path}${at}`)?.message ?? null;
  const dates = book.all.filter((f) => f.isDate && f.made === null);
  const mayLimit = kindOf(body) === 'Tabular' && path === '';

  const menu: MenuEntry[] = [
    { id: 'logic', label: logic === null ? 'Add Filter Logic' : 'Remove Filter Logic', disabled: criteria.length === 0, onSelect: () => onChange(setLogic(body, logic === null ? everyRow(criteria.length) : null)) },
    { id: 'cross', label: 'Add Cross Filter', disabled: crosses.length >= MOST.crossFilters || !base, onSelect: () => setCross('new') },
    ...(mayLimit ? [{ id: 'limit', label: limit === null ? 'Add Row Limit' : 'Remove Row Limit', onSelect: () => { setLimiting(limit === null); onChange(put(body, 'rowLimit', limit === null ? 10 : undefined)); } }] : []),
  ];
  const labelOf = (object: string): string => objects.find((o) => o.name === object)?.labelPlural ?? object;

  return (
    <div className="rp-filters">
      {onlyValues ? null : (
        <div className="rp-add-line">
          <Combobox label="Add filter" hideLabel searchable placeholder="Add filter..." disabled={criteria.length >= MOST.criteria} options={book.options((f) => !['encryptedstring', 'location', 'address'].includes(f.type))} value={null}
            onChange={(name) => { const f = book.find(name); if (f) { const start = startRow(f.name, f.type as FieldType); setAdding({ column: f.name, operator: start.operation, value: start.value, columnToColumn: false }); } }} />
          <MenuButton icon="utility:down" label="More filter options" variant="border-filled" items={menu} />
        </div>
      )}
      {logic !== null ? (
        <Textarea label="Filter Logic" value={logic} rows={2} readOnly={onlyValues} error={filterLogicProblem(logic, criteria.length)} onChange={(v) => onChange(setLogic(body, v))} />
      ) : null}
      <h3 className="rp-side-title">Filters</h3>
      <FilterCard label="Show Me" words={scopeWords(text(body['scope']) ?? 'organization', plural)} error={wrong('scope')}
        editor={(close) => <ScopeEditor value={text(body['scope']) ?? 'organization'} plural={plural} onCancel={close} onApply={(scope) => { onChange(put(body, 'scope', scope)); close(); }} />} />
      {time || dates.length > 0 ? (
        <FilterCard label={time ? book.label(time.column) : dates.find((d) => /CreatedDate$/.test(d.name))?.label ?? dates[0]!.label} words={timeWords(time)} error={wrong('timeFrameFilter')}
          editor={(close) => <TimeEditor value={time ?? { column: (dates.find((d) => /CreatedDate$/.test(d.name)) ?? dates[0]!).name, interval: 'INTERVAL_CUSTOM', start: null, end: null }} book={book} onCancel={close} onApply={(t) => { onChange(setTimeFrame(body, t)); close(); }} />} />
      ) : null}
      {criteria.map((item, i) => {
        const entry = readEntry(item);
        return (
          <FilterCard key={`${i} ${entry.column}`} number={logic === null ? undefined : i + 1} label={book.label(entry.column)} words={entryWords(book, entry)} error={wrong(`filter.criteriaItems[${i}]`)} onRemove={onlyValues ? undefined : () => onChange(removeCriterion(body, i))} locked={entry.locked}
            editor={onlyValues && entry.locked ? undefined : (close) => <CriterionEditor value={entry} book={book} fixedField={onlyValues} onCancel={close} onApply={(e) => { onChange(putCriterion(body, i, e)); close(); }} />} />
        );
      })}
      {adding ? (
        <FilterCard key={`new ${adding.column}`} startOpen label={book.label(adding.column)} words="" onClose={() => setAdding(null)}
          editor={(close) => <CriterionEditor value={adding} book={book} onCancel={close} onApply={(e) => { onChange(putCriterion(body, criteria.length, e)); close(); }} />} />
      ) : null}
      {crosses.length > 0 ? <h3 className="rp-side-title">Cross Filters</h3> : null}
      {crosses.map((item, i) => (
        <div key={i} className="rp-filter" data-wrong={wrong(`crossFilters[${i}]`) ? true : undefined}>
          {onlyValues ? <div className="rp-filter-open"><span className="rp-filter-label">{crossWords(item, plural, labelOf)}</span></div> : (
            <>
              <button type="button" className="rp-filter-open" title={wrong(`crossFilters[${i}]`) ?? undefined} onClick={() => setCross(i)}><span className="rp-filter-label">{crossWords(item, plural, labelOf)}</span></button>
              <ButtonIcon icon="utility:close" size="x-small" label="Remove cross filter" onClick={() => onChange(removeCrossFilter(body, i))} />
            </>
          )}
        </div>
      ))}
      {limit !== null && mayLimit ? <Input type="number" label="Row Limit" min={1} max={2000} scale={0} value={limit} autoFocus={limiting} disabled={onlyValues} hint="Shows only the first rows of the report's order." onChange={(n) => onChange(put(body, 'rowLimit', n ?? undefined))} /> : null}
      {cross !== null ? (
        <CrossFilterWindow base={base?.name ?? ''} baseLabel={plural} item={cross === 'new' ? null : crosses[cross] ?? null} onClose={() => setCross(null)}
          onApply={(item) => { onChange(putCrossFilter(body, cross === 'new' ? crosses.length : cross, item)); setCross(null); }} />
      ) : null}
    </div>
  );
}
