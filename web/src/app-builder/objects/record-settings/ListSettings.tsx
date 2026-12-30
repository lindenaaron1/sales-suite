import type { ReactNode } from 'react';
import { labelOf } from '../../../sales/fields/kinds';
import { chartGroups, chartName, groupFields, moneyFields, numberFields, usualCharts, usualKanban } from '../../../sales/lists/groups';
import { Button, ButtonIcon, Card, Combobox, DualListbox, Input, RadioGroup, Spinner } from '../../../ui';
import { listSetting, listSettingsOf, type DescribeView, type Design, type IntelligenceSettings, type JsonObject, type KanbanSettings, type ListChart, type ListDisplay, type ObjectDef } from '../../engine';
import { useDescribeLoad, useDesigns } from '../../frame/context';
import { columnOptions, fieldOptions, SaveError, SetupCard, useDraftOf } from '../shared';
import { useSettingEditor } from './index';

const DISPLAYS: readonly { readonly value: ListDisplay; readonly label: string }[] = [{ value: 'table', label: 'Table' }, { value: 'kanban', label: 'Kanban' }, { value: 'split', label: 'Split View' }];
const TYPES = [{ value: 'column', label: 'Vertical Bar Chart' }, { value: 'bar', label: 'Horizontal Bar Chart' }, { value: 'donut', label: 'Donut Chart' }] as const;
const AGGREGATES = (['Count', 'Sum', 'Average'] as const).map((value) => ({ value, label: value }));

/** How the lists of an object start out. An object made in the Builder has no such design until it is saved here once. */
export function ListSettingsPage({ object }: { readonly object: ObjectDef }) {
  const found = useDesigns('setting');
  const { data: describe, error } = useDescribeLoad(object.name);
  if (!found.data || !describe) return <Card>{found.error ?? error ? <SaveError error={(found.error ?? error)!} /> : <div className="lb-wait"><Spinner /></div>}</Card>;
  const name = listSetting(object.name);
  const design = found.data.find((d) => d.name === name) ?? { name, label: `List view settings: ${object.label}`, body: { object: object.name }, version: 0, locked: false, lockReason: null };
  return <Settings key={design.version} design={design} describe={describe} onSaved={found.reload} />;
}

interface Draft {
  readonly display: ListDisplay;
  readonly kanban: KanbanSettings | null;
  readonly charts: readonly ListChart[];
  readonly pickColumns: readonly string[];
  readonly intelligence: IntelligenceSettings | null;
}
export function listProblem({ charts, intelligence }: Pick<Draft, 'charts' | 'intelligence'>): string | null {
  if (charts.some((c) => c.aggregate !== 'Count' && !c.field)) return 'Choose the field that a chart adds up.';
  if (intelligence && !(Number.isInteger(intelligence.idleDays) && intelligence.idleDays > 0)) return 'Type a whole number of days, at least 1.';
  return null;
}

interface SettingsProps {
  readonly design: Pick<Design, 'name' | 'label' | 'body' | 'version' | 'locked' | 'lockReason'>;
  readonly describe: DescribeView;
  readonly onSaved: () => void;
}
function Settings({ design, describe, onSaved }: SettingsProps) {
  const saved = listSettingsOf(describe.name, design.body);
  // A chart without a name of its own goes by the names of the object and the field.
  const start: Draft = { ...saved, kanban: usualKanban(describe, saved), charts: usualCharts(describe, saved).map((c) => (c.name === chartName(describe, c) ? { ...c, name: '' } : c)) };
  const { draft, set, dirty } = useDraftOf(start, `${design.version}`);
  const { error, buttons, window } = useSettingEditor(design, dirty, listProblem(draft), onSaved);
  const put = (more: Partial<Draft>): void => set((d) => ({ ...d, ...more }));
  const body = (): JsonObject => ({ ...draft, charts: draft.charts.map((c) => ({ ...c, name: c.name.trim(), field: c.aggregate === 'Count' ? null : c.field })) }) as unknown as JsonObject;
  const { kanban, intelligence } = draft;
  // The lists of events are always a table.
  const isEvents = describe.name === 'Event';
  return (
    <SetupCard over={describe.label} title="List View Settings" design={design} error={error} actions={buttons(body)}>
      <p>How the lists of {describe.labelPlural} start out. Who chose something else on a list keeps that choice.</p>
      {isEvents ? null : (
        <Part title="Display">
          <RadioGroup label="A list opens as" value={draft.display} options={DISPLAYS} onChange={(display) => put({ display })} />
        </Part>
      )}
      {kanban && !isEvents ? (
        <Part title="Kanban">
          <Combobox label="Group By" required options={fieldOptions(groupFields(describe))} value={kanban.groupBy} onChange={(groupBy) => groupBy && put({ kanban: { ...kanban, groupBy } })} />
          <Combobox label="Summarize By" noneOption options={fieldOptions(moneyFields(describe))} value={kanban.summarizeBy} onChange={(summarizeBy) => put({ kanban: { ...kanban, summarizeBy } })} />
        </Part>
      ) : null}
      <h3 className="ob-bar">Charts</h3>
      <Charts describe={describe} charts={draft.charts} onChange={(charts) => put({ charts })} />
      <h3 className="ob-bar">Choosing Records</h3>
      <p>The columns shown where {describe.labelPlural} are searched and ticked, as for a campaign or an actionable list.</p>
      <DualListbox label="Columns when choosing records" rows={6} availableLabel="Available Fields" selectedLabel="Visible Fields" options={columnOptions(showable(describe), draft.pickColumns, describe)} value={draft.pickColumns} onChange={(pickColumns) => put({ pickColumns })} />
      {intelligence ? <Intelligence describe={describe} settings={intelligence} onChange={(more) => put({ intelligence: { ...intelligence, ...more } })} /> : null}
      {window}
    </SetupCard>
  );
}
const showable = (describe: DescribeView) => describe.fields.filter((f) => f.type !== 'encryptedstring' && f.type !== 'id' && f.type !== 'address');
const Part = ({ title, children }: { readonly title: string; readonly children: ReactNode }) => <><h3 className="ob-bar">{title}</h3><div className="lb-form ob-short">{children}</div></>;

interface ChartsProps { readonly describe: DescribeView; readonly charts: readonly ListChart[]; readonly onChange: (charts: readonly ListChart[]) => void }
function Charts({ describe, charts, onChange }: ChartsProps) {
  const put = (at: number, more: Partial<ListChart>): void => onChange(charts.map((c, i) => (i === at ? { ...c, ...more } : c)));
  return (
    <>
      <table className="lb-table">
        <thead><tr>{['Name', 'Type', 'Shows', 'Field', 'Grouped By'].map((h) => <th key={h} scope="col">{h}</th>)}<th scope="col"><span className="slds-assistive-text">Actions</span></th></tr></thead>
        <tbody>{charts.map((c, i) => {
          const named = (what: string): string => `Chart ${i + 1}: ${what}`;
          return (
            <tr key={i}>
              <td><Input label={named('name')} hideLabel maxLength={80} placeholder={chartName(describe, c)} value={c.name} onChange={(name) => put(i, { name })} /></td>
              <td><Combobox label={named('type')} hideLabel options={TYPES} value={c.type} onChange={(type) => type && put(i, { type: type as ListChart['type'] })} /></td>
              <td><Combobox label={named('shows')} hideLabel options={AGGREGATES} value={c.aggregate} onChange={(aggregate) => aggregate && put(i, { aggregate: aggregate as ListChart['aggregate'] })} /></td>
              <td><Combobox label={named('field')} hideLabel searchable disabled={c.aggregate === 'Count'} options={fieldOptions(numberFields(describe))} value={c.aggregate === 'Count' ? null : c.field} onChange={(field) => put(i, { field })} /></td>
              <td><Combobox label={named('grouped by')} hideLabel searchable options={fieldOptions(chartGroups(describe))} value={c.groupBy} onChange={(groupBy) => groupBy && put(i, { groupBy })} /></td>
              <td className="ob-row-actions"><ButtonIcon icon="utility:delete" size="small" disabled={charts.length < 2} label={`Remove chart ${i + 1}`} onClick={() => onChange(charts.filter((_, n) => n !== i))} /></td>
            </tr>
          );
        })}</tbody>
      </table>
      <Button icon="utility:add" onClick={() => onChange([...charts, { name: '', type: 'column', aggregate: 'Count', field: null, groupBy: charts[0]?.groupBy ?? 'OwnerId' }])}>Add Chart</Button>
    </>
  );
}

interface IntelligenceProps { readonly describe: DescribeView; readonly settings: IntelligenceSettings; readonly onChange: (more: Partial<IntelligenceSettings>) => void }
function Intelligence({ describe, settings: { columns, editable, filterFields, idleDays }, onChange }: IntelligenceProps) {
  const lists = { rows: 6, availableLabel: 'Available Fields' } as const;
  const shown = describe.fields.filter((f) => columns.includes(f.name));
  return (
    <>
      <h3 className="ob-bar">Intelligence View</h3>
      <p>The table always starts with {labelOf(describe, describe.nameField)} and ends with Last Activity.</p>
      <DualListbox {...lists} label="Columns" selectedLabel="Visible Fields" options={columnOptions(showable(describe).filter((f) => f.name !== describe.nameField), columns, describe)} value={columns}
        onChange={(next) => onChange({ columns: next, editable: editable.filter((f) => next.includes(f)) })} />
      <DualListbox {...lists} label="Columns that can be changed in the table" selectedLabel="Can Be Changed" options={fieldOptions(shown.filter((f) => f.updateable))} value={editable} onChange={(next) => onChange({ editable: next })} />
      <DualListbox {...lists} label="Fields under the filter button" selectedLabel="Filters" options={fieldOptions(describe.fields.filter((f) => (f.picklist?.length ?? 0) > 0))} value={filterFields} onChange={(next) => onChange({ filterFields: next })} />
      <div className="lb-form ob-short"><Input label="Idle after this many days without an activity" type="number" min={1} max={3650} scale={0} value={idleDays} onChange={(days) => onChange({ idleDays: days ?? 0 })} /></div>
    </>
  );
}
