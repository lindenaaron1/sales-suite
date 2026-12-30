import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Button, Card, Illustration, Spinner } from '../../../ui';
import type { OpenDesign } from '../../api/client';
import { VersionsWindow } from '../../designs/windows';
import { type FieldDef, type ObjectDef } from '../../engine';
import { useDescribe, useDesigns, useMoment, usePersonName } from '../../frame/context';
import { pathTo } from '../../frame/routes';
import { Facts, Go, Opened, SetupCard, Tick, useGoSaved, useObjectLabels, useOpenDesign } from '../shared';
import { ChangeType } from './ChangeType';
import { draftOf } from './draft';
import { EditField } from './EditField';
import { DeleteFieldWindow, UsesWindow } from './FieldWindows';
import { LookupFilterFacts } from './LookupFilterPart';
import { ReplaceWindow } from './ReplaceWindow';
import { kindsToChangeTo, typeWords } from './types';

/** One field: what it is, and Edit, uses, type and Delete. System fields such as Created By have no design; they are only shown. */
export function FieldPage({ object, name }: { readonly object: ObjectDef; readonly name: string }) {
  const describe = useDescribe(object.name);
  const designs = useDesigns('field', object.name);
  const field = describe?.fields.find((f) => f.name === name);
  const designed = designs.data?.some((d) => d.name === `${object.name}.${name}`);
  if (!describe || designed === undefined) return <Card>{designs.error ? <Illustration picture="none" title="This could not be opened." action={<Button onClick={designs.reload}>Try again</Button>}>{designs.error}</Illustration> : <div className="lb-wait"><Spinner /></div>}</Card>;
  if (!field) return <Card><Illustration picture="none" title="There is no such field.">It may have been deleted. <Go to={pathTo('objects', object.name, 'fields')}>See all fields of {object.label}</Go></Illustration></Card>;
  return designed ? <Designed object={object} field={field} /> : <FieldFacts object={object} field={field} />;
}

function Designed({ object, field }: { readonly object: ObjectDef; readonly field: FieldDef }) {
  const loaded = useOpenDesign({ kind: 'field', name: `${object.name}.${field.name}` });
  const { search } = useLocation();
  const [mode, setMode] = useState<'view' | 'edit' | 'type'>(search === '?edit' ? 'edit' : 'view');
  const back = (): void => setMode('view');
  const saved = (): void => { setMode('view'); loaded.reload(); };
  return (
    <Opened of={loaded}>
      {(design) => {
        const props = { object, field, design, onCancel: back, onSaved: saved };
        if (mode === 'edit' && !design.locked) return <EditField {...props} />;
        if (mode === 'type' && !design.locked) return <ChangeType {...props} />;
        return <FieldFacts object={object} field={field} design={design} onEdit={() => setMode('edit')} onChangeType={() => setMode('type')} onSaved={loaded.reload} />;
      }}
    </Opened>
  );
}

interface FactsProps {
  readonly object: ObjectDef;
  readonly field: FieldDef;
  readonly design?: OpenDesign;
  readonly onEdit?: () => void;
  readonly onChangeType?: () => void;
  readonly onSaved?: () => void;
}
function FieldFacts({ object, field: f, design, onEdit, onChangeType, onSaved }: FactsProps) {
  const labelOf = useObjectLabels();
  const goSaved = useGoSaved();
  const person = usePersonName();
  const moment = useMoment();
  const [open, setOpen] = useState<'uses' | 'delete' | 'versions' | 'replace' | null>(null);
  const controlling = useDescribe(object.name)?.fields.find((x) => x.name === f.controllingField);
  const body = design?.body ?? {};
  const draft = design && draftOf(f.name, design.label, body);
  const close = (): void => setOpen(null);
  const list = pathTo('objects', object.name, 'fields');
  const can = design && !design.locked;
  const actions = (
    <>
      {design ? <Button disabled={!can} onClick={onEdit}>Edit</Button> : null}
      <Button onClick={() => setOpen('uses')}>Where is this used?</Button>
      {can && f.picklist && f.formula === undefined ? <Button onClick={() => setOpen('replace')}>Replace</Button> : null}
      {can && f.custom && !f.usedByProgram && kindsToChangeTo(draft!.kind).length ? <Button onClick={onChangeType}>Change Field Type</Button> : null}
      {design ? <Button onClick={() => setOpen('versions')}>Versions</Button> : null}
      {can && f.custom ? <Button onClick={() => setOpen('delete')}>Delete</Button> : null}
    </>
  );
  const tick = (label: string, on: boolean | undefined): readonly [string, React.ReactNode] => [label, <Tick key={label} on={on === true} label={label} />];
  return (
    <SetupCard over={`${object.label} ${f.custom ? 'Custom' : 'Standard'} Field`} title={f.label} back={{ label: `${object.label} Fields`, to: list }} actions={actions} design={design}>
      <Facts title="Field Information" rows={[
        ['Field Label', f.label], ['Object Name', object.label], ['API Name', f.name], ['Data Type', typeWords(f, labelOf)], ['Help Text', f.helpText ?? ''], ['Description', f.description ?? ''],
        ...(design ? [['Modified By', `${person(design.updatedBy)}, ${moment(design.updatedAt)}`] as const] : [['About', 'Sales Suite fills this field in itself.'] as const]),
        f.usedByProgram ? ['Used by the Program', f.usedByProgram] : null,
      ]} />
      <Facts title="General Options" rows={[
        tick('Required', f.required), tick('Unique', f.unique), tick('External ID', f.externalId), tick('Track History', f.trackHistory),
        draft && (draft.defaultValue || f.type === 'boolean') ? ['Default Value', f.type === 'boolean' ? (draft.defaultValue === 'true' ? 'Checked' : 'Unchecked') : <span key="d" className="ob-code">{draft.defaultValue}</span>] : null,
      ]} />
      {f.formula !== undefined ? (
        <section><h3 className="ob-bar">Formula Options</h3>{f.computedBy ? <p>The server works this field out with fixed rules. The formula shows what they do.</p> : null}<pre className="ob-code ob-code-block">{f.formula}</pre>{draft ? <p className="lb-weak">{draft.blankAsZero ? 'Blank fields are treated as zeroes.' : 'Blank fields are treated as blanks.'}</p> : null}</section>
      ) : null}
      {f.rollup ? <Facts title="Roll-Up Summary Options" rows={[['Summarized Object', labelOf(f.rollup.childObject)], ['Summary Type', f.rollup.operation.toUpperCase()], ['Field to Aggregate', f.rollup.summarizedField ?? ''], ['Filter Criteria', f.rollup.filters?.length ? f.rollup.filters.map((x) => `${x.field} ${x.operator} ${String(x.value ?? 'blank')}`).join(', ') : 'All records']]} /> : null}
      {f.type === 'reference' ? <Facts title="Lookup Options" rows={[['Related To', (f.referenceTo ?? []).map(labelOf).join(', ')], ['Child Relationship Name', draft?.relationshipName ?? ''], ['What to do if the lookup record is deleted?', draft?.whenDeleted === 'Restrict' ? "Don't allow deletion" : draft?.whenDeleted === 'Cascade' ? 'Delete this record also' : 'Clear the value of this field']]} /> : null}
      {draft?.lookupFilter && draft.relatedTo ? <LookupFilterFacts filter={draft.lookupFilter} object={object.name} target={draft.relatedTo} /> : null}
      {f.controllingField ? <Facts title="Field Dependencies" rows={[['Controlling Field', <Go key="c" to={pathTo('objects', object.name, 'field-dependencies', f.name)}>{controlling?.label ?? f.controllingField}</Go>]]} /> : null}
      {f.picklist ? (
        <section>
          <h3 className="ob-bar">Values</h3>
          {draft?.globalSet ? <p>From the global value set "{draft.globalSet}".</p> : null}
          <div className="ob-scroll"><table className="lb-table"><thead><tr><th scope="col">Values</th><th scope="col">API Name</th><th scope="col">Default</th><th scope="col">Active</th></tr></thead>
            <tbody>{f.picklist.map((v, i) => <tr key={`${v.value} ${i}`}><th scope="row">{v.label}</th><td>{v.value}</td><td><Tick on={v.default === true} label="Default" /></td><td><Tick on={v.active !== false} label="Active" /></td></tr>)}</tbody></table></div>
        </section>
      ) : null}
      {open === 'uses' ? <UsesWindow object={object} field={f} onClose={close} /> : null}
      {open === 'replace' ? <ReplaceWindow object={object} field={f} onClose={close} /> : null}
      {open === 'delete' ? <DeleteFieldWindow object={object} field={f} onClose={close} onDone={() => goSaved(list)} /> : null}
      {open === 'versions' && design ? <VersionsWindow design={design} onClose={close} onRestored={() => { close(); onSaved?.(); }} /> : null}
    </SetupCard>
  );
}

