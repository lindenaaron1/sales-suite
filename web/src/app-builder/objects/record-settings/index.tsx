import { Fragment, useState } from 'react';
import { labelOf } from '../../../sales/fields/kinds';
import { Button, ButtonIcon, Combobox, DualListbox, Input, RadioGroup, useToast } from '../../../ui';
import { VersionsWindow } from '../../designs/windows';
import { CONVERSION_SETTING, conversionOf, CONVERTED_OBJECTS, duplicateRulesOf, duplicateSetting, onObject, type ConvertedObject, type DescribeView, type JsonObject, type LeadConversion, type MappedField, type ObjectDef } from '../../engine';
import type { OpenDesign } from '../../api/client';
import { useDescribeLoad, useSession } from '../../frame/context';
import { useUnsaved } from '../../frame/leave';
import { columnOptions, fieldOptions, Opened, SetupCard, useDraftOf, useOpenDesign, useSaveDesign } from '../shared';
import { kindOf, mappingProblem, rulesProblem, targetsFor } from './model';

interface EditorProps<D> {
  readonly design: OpenDesign;
  readonly describes: D;
  readonly onSaved: () => void;
}

/** Save, Versions and what went wrong: the same on every page of settings. `version` 0: nothing was saved yet. */
export function useSettingEditor(design: Pick<OpenDesign, 'name' | 'label' | 'body' | 'version'>, dirty: boolean, problem: string | null, onSaved: () => void) {
  const toast = useToast();
  const { busy, error, save } = useSaveDesign();
  const [tried, setTried] = useState(false);
  const [versions, setVersions] = useState(false);
  useUnsaved(dirty);
  const submit = (body: JsonObject): void => {
    setTried(true);
    if (problem) return;
    save({ kind: 'setting', name: design.name, label: design.label, body: { ...design.body, ...body }, baseVersion: design.version || null }, () => {
      setTried(false);
      toast({ variant: 'success', title: `"${design.label}" was saved.` });
      onSaved();
    });
  };
  return {
    error: tried && problem ? problem : error,
    buttons: (body: () => JsonObject) => <><Button variant="brand" disabled={busy || !dirty} onClick={() => submit(body())}>Save</Button>{design.version ? <Button onClick={() => setVersions(true)}>Versions</Button> : null}</>,
    window: versions ? <VersionsWindow design={design as OpenDesign} onClose={() => setVersions(false)} onRestored={() => { setVersions(false); onSaved(); }} /> : null,
  };
}

type ConversionDescribes = Readonly<Record<ConvertedObject | 'Lead', DescribeView>>;
export function LeadConversionPage() {
  const loaded = useOpenDesign({ kind: 'setting', name: CONVERSION_SETTING });
  const objects = [useDescribeLoad('Lead'), useDescribeLoad('Account'), useDescribeLoad('Contact'), useDescribeLoad('Opportunity')] as const;
  const [{ data: Lead }, { data: Account }, { data: Contact }, { data: Opportunity }] = objects;
  const describes = {
    data: Lead && Account && Contact && Opportunity ? { Lead, Account, Contact, Opportunity } : null,
    error: objects.find((o) => o.error)?.error ?? null,
    reload: () => { for (const o of objects) if (o.error) o.reload(); },
  };
  return <Opened of={loaded}>{(design) => <Opened of={describes}>{(all) => <Conversion key={design.version} design={design} describes={all} onSaved={loaded.reload} />}</Opened>}</Opened>;
}

function Conversion({ design, describes, onSaved }: EditorProps<ConversionDescribes>) {
  const { objects } = useSession();
  const { draft, set, dirty } = useDraftOf<LeadConversion>(conversionOf(design.body), `${design.version}`);
  const { error, buttons, window } = useSettingEditor(design, dirty, mappingProblem(draft.mapping), onSaved);
  const nameOf = (object: string): string => objects.find((o) => o.name === object)?.label ?? object;
  const stages = (describes.Opportunity.fields.find((f) => f.name === 'StageName')?.picklist ?? []).filter((p) => p.active !== false || p.value === draft.stage);
  const put = (mapping: readonly MappedField[]): void => set((d) => ({ ...d, mapping }));
  return (
    <SetupCard over="Lead" title="Lead Conversion" design={design} error={error} actions={buttons(() => ({ ...draft }) as unknown as JsonObject)}>
      <p>What &quot;Convert&quot; copies from a lead into the records it makes. What is typed in the window comes first, and a blank field of the lead is not copied.</p>
      {CONVERTED_OBJECTS.map((object) => (
        <Copied key={object} object={object} label={nameOf(object)} lead={describes.Lead} to={describes[object]} mapping={draft.mapping} onChange={put} />
      ))}
      <h3 className="ob-bar">New {nameOf('Opportunity')}</h3>
      <div className="lb-form ob-short">
        <Combobox label={labelOf(describes.Opportunity, 'StageName')} options={stages.map(({ value, label }) => ({ value, label }))} value={draft.stage} onChange={(stage) => stage && set((d) => ({ ...d, stage }))} />
        <RadioGroup label={labelOf(describes.Opportunity, 'CloseDate')} value={draft.closeInDays === null ? 'quarter' : 'days'} options={[{ value: 'quarter', label: 'The last day of the quarter' }, { value: 'days', label: 'A number of days after the conversion' }]} onChange={(v) => set((d) => ({ ...d, closeInDays: v === 'days' ? 30 : null }))} />
        {draft.closeInDays !== null ? <Input label="Days" type="number" min={0} max={1000} scale={0} value={draft.closeInDays} onChange={(n) => set((d) => ({ ...d, closeInDays: n ?? 0 }))} /> : null}
      </div>
      {([['matches', 'Records that are there already', 'What the window shows below the name of a record that can be chosen instead of a new one.'], ['shown', 'The window after it', 'The fields it shows of each record, below the name.']] as const).map(([part, title, help]) => <Fragment key={part}>
      <h3 className="ob-bar">{title}</h3>
      <p>{help}</p>
      {CONVERTED_OBJECTS.map((object) => {
        const shown = onObject(draft[part], object).filter((f) => f !== 'Name');
        return (
          <DualListbox key={object} label={nameOf(object)} rows={5} availableLabel="Available Fields" selectedLabel="Shown Fields" options={columnOptions(describes[object].fields.filter((f) => f.name !== 'Name' && f.type !== 'encryptedstring'), shown, describes[object])}
            value={shown} onChange={(fields) => set((d) => ({ ...d, [part]: CONVERTED_OBJECTS.flatMap((o) => (o === object ? [...(part === 'shown' ? ['Name'] : []), ...fields] : onObject(d[part], o)).map((f) => `${o}.${f}`)) }))} />
        );
      })}
      </Fragment>)}
      {window}
    </SetupCard>
  );
}

interface CopiedProps {
  readonly object: ConvertedObject;
  readonly label: string;
  readonly lead: DescribeView;
  readonly to: DescribeView;
  readonly mapping: readonly MappedField[];
  readonly onChange: (mapping: readonly MappedField[]) => void;
}
/** The rows of one object. The others stay in `mapping` as they are. */
function Copied({ object, label, lead, to, mapping, onChange }: CopiedProps) {
  const rows = mapping.flatMap((m, at) => (m.mapsTo.startsWith(`${object}.`) ? [{ at, field: m.field, target: m.mapsTo.slice(object.length + 1) }] : []));
  const from = lead.fields.filter((f) => kindOf(f) !== null);
  const put = (at: number, next: MappedField): void => onChange(mapping.map((m, i) => (i === at ? next : m)));
  return (
    <section aria-label={label}>
      <h3 className="ob-bar">New {label}</h3>
      <table className="lb-table">
        <thead><tr><th scope="col">Field of the lead</th><th scope="col">Goes to</th><th scope="col"><span className="slds-assistive-text">Actions</span></th></tr></thead>
        <tbody>{rows.map(({ at, field, target }, i) => {
          const source = lead.fields.find((f) => f.name === field);
          const offered = source ? targetsFor(source, to) : [];
          return (
            <tr key={at}>
              <td><Combobox label={`${label}, row ${i + 1}: field of the lead`} hideLabel searchable placeholder="Search fields..." options={fieldOptions(from)} value={field || null} onChange={(name) => {
                const next = lead.fields.find((f) => f.name === name);
                if (next) put(at, { field: next.name, mapsTo: `${object}.${targetsFor(next, to).some((f) => f.name === target) ? target : ''}` });
              }} /></td>
              <td><Combobox label={`${label}, row ${i + 1}: goes to`} hideLabel searchable placeholder="Search fields..." disabled={!source} options={fieldOptions(offered)} value={target || null} onChange={(name) => name && put(at, { field, mapsTo: `${object}.${name}` })} /></td>
              <td className="ob-row-actions"><ButtonIcon icon="utility:delete" size="small" label={`Remove row ${i + 1} of ${label}`} onClick={() => onChange(mapping.filter((_, n) => n !== at))} /></td>
            </tr>
          );
        })}</tbody>
      </table>
      <Button icon="utility:add" aria-label={`Add a field to ${label}`} onClick={() => onChange([...mapping, { field: '', mapsTo: `${object}.` }])}>Add Field</Button>
    </section>
  );
}

export function DuplicateRulesPage({ object }: { readonly object: ObjectDef }) {
  const loaded = useOpenDesign({ kind: 'setting', name: duplicateSetting(object.name) });
  const describe = useDescribeLoad(object.name);
  return <Opened of={loaded}>{(design) => <Opened of={describe}>{(describes) => <Rules key={design.version} design={design} describes={describes} onSaved={loaded.reload} />}</Opened>}</Opened>;
}

/** The server compares these as they are stored. */
const COMPARED: ReadonlySet<string> = new Set(['text', 'number', 'date', 'datetime']);
function Rules({ design, describes: describe, onSaved }: EditorProps<DescribeView>) {
  const { draft, set, dirty } = useDraftOf(duplicateRulesOf(describe.name, design.body), `${design.version}`);
  const { error, buttons, window } = useSettingEditor(design, dirty, rulesProblem(draft.rules, draft.columns), onSaved);
  const usable = describe.fields.filter((f) => { const kind = kindOf(f); return f.type !== 'longtextarea' && f.type !== 'richtext' && f.type !== 'textarea' && kind !== null && (COMPARED.has(kind) || kind.startsWith('reference:')); });
  return (
    <SetupCard over={describe.label} title="Duplicate Rules" design={design} error={error} actions={buttons(() => ({ ...draft }) as unknown as JsonObject)}>
      <p>A record is a possible duplicate of another one when all the fields of one rule are the same in both. A rule with a blank field is passed over. This only warns: Save works the second time.</p>
      {draft.rules.map((rule, i) => (
        <section key={i} aria-label={`Rule ${i + 1}`}>
          <h3 className="ob-bar">Rule {i + 1}{rule.fields.length > 0 ? `: ${rule.fields.map((f) => labelOf(describe, f)).join(' and ')}` : ''}</h3>
          <DualListbox label={`Fields of rule ${i + 1}`} hideLabel rows={5} availableLabel="Available Fields" selectedLabel="The Same in Both" options={columnOptions(usable, rule.fields, describe)} value={rule.fields}
            onChange={(fields) => set((d) => ({ ...d, rules: d.rules.map((r, n) => (n === i ? { fields } : r)) }))} />
          <Button variant="base" aria-label={`Remove rule ${i + 1}`} onClick={() => set((d) => ({ ...d, rules: d.rules.filter((_, n) => n !== i) }))}>Remove this rule</Button>
        </section>
      ))}
      <Button icon="utility:add" onClick={() => set((d) => ({ ...d, rules: [...d.rules, { fields: [] }] }))}>Add Rule</Button>
      <h3 className="ob-bar">Columns of the window &quot;Find Duplicates&quot;</h3>
      <DualListbox label="Columns" hideLabel rows={8} availableLabel="Available Fields" selectedLabel="Columns" options={columnOptions(describe.fields.filter((f) => f.type !== 'encryptedstring'), draft.columns, describe)} value={draft.columns} onChange={(columns) => set((d) => ({ ...d, columns }))} />
      {window}
    </SetupCard>
  );
}
