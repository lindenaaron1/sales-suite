import { Checkbox, Combobox, Input, RadioGroup } from '../../../ui';
import type { JsonObject } from '../../engine';
import { useEditor, type NodeEdit } from '../editor/context';
import { matchOf, severalName } from '../flow';
import { isObject, objects, patch, put, startOf, text } from '../model/body';
import { ReferenceInput, ValueInput } from '../resources/ValueInput';
import { FieldInput, FieldValues, Filters, ObjectInput, requiredFields, useObject } from './fields';

export function GetRecordsPanel({ node, disabled, change }: NodeEdit) {
  const name = text(node['object']);
  const object = useObject(name);
  const { objects: all } = useEditor();
  const queried = Array.isArray(node['queriedFields']) ? node['queriedFields'].map(String) : [];
  const onlyFirst = node['getFirstRecordOnly'] !== false;
  const stored = text(node['outputReference']);
  const separate = objects(node['outputAssignments']).length > 0;
  const plural = all.find((o) => o.value === name)?.label ?? name;
  const store = separate ? 'separate' : 'outputReference' in node ? 'variable' : queried.length ? 'choose' : 'automatic';
  const sort = text(node['sortField']);
  const setObject = (next: string): void => change(patch(node, { object: next, filters: [], filterLogic: 'and', sortField: undefined, sortOrder: undefined, queriedFields: undefined, outputAssignments: undefined }));
  return (
    <>
      <section className="fb-part lb-form"><h3>Get Records of This Object</h3><ObjectInput value={name} disabled={disabled} onChange={setObject} /></section>
      {object ? (
        <>
          <section className="fb-part"><h3>Filter {plural} Records</h3><Filters holder={node} object={name} disabled={disabled} onChange={change} noneLabel="None - Get All Records" /></section>
          <section className="fb-part lb-form">
            <h3>Sort {plural} Records</h3>
            <Combobox label="Sort Order" disabled={disabled} options={[{ value: 'none', label: 'Not Sorted' }, { value: 'Asc', label: 'Ascending' }, { value: 'Desc', label: 'Descending' }]} value={text(node['sortOrder']) || 'none'}
              onChange={(v) => { if (v) change(v === 'none' ? patch(node, { sortOrder: undefined, sortField: undefined }) : patch(node, { sortOrder: v, sortField: sort || 'Id' })); }} />
            {node['sortOrder'] ? <FieldInput label="Sort By" object={object} value={sort} disabled={disabled} onChange={(v) => change({ ...node, sortField: v })} /> : null}
          </section>
          <section className="fb-part lb-form">
            <RadioGroup label="How Many Records to Store" disabled={disabled} value={onlyFirst ? 'first' : 'all'} onChange={(v) => change(patch(node, { getFirstRecordOnly: v === 'first', ...(v === 'first' && { limit: undefined }) }))} options={[{ value: 'first', label: 'Only the first record' }, { value: 'all', label: 'All records' }]} />
            {onlyFirst ? null : <Limit node={node} disabled={disabled} change={change} />}
            {store === 'separate' ? <p className="lb-weak">The field values go into separate variables. That is kept as it is.</p> : (
              <RadioGroup label="How to Store Record Data" disabled={disabled} value={store} options={[{ value: 'automatic', label: 'Automatically store all fields' }, { value: 'choose', label: 'Choose fields and let the program do the rest' }, { value: 'variable', label: 'Choose fields and assign variables (advanced)' }]}
                onChange={(v) => change(v === 'automatic' ? patch(node, { storeOutputAutomatically: true, queriedFields: undefined, outputReference: undefined }) : v === 'choose' ? patch(node, { storeOutputAutomatically: true, queriedFields: queried.length ? queried : ['Id'], outputReference: undefined }) : patch(node, { storeOutputAutomatically: false, queriedFields: queried.length ? queried : ['Id'], outputReference: '' }))} />
            )}
            {store === 'variable' ? <ReferenceInput label={onlyFirst ? 'Record' : 'Record Collection'} required value={stored} disabled={disabled} accepts={(t, path) => t.type === 'record' && t.collection === !onlyFirst && (t.object ?? name) === name && !path.includes('.') && !path.startsWith('$')} onChange={(v) => change({ ...node, outputReference: v })} /> : null}
            {store === 'choose' || store === 'variable' ? (
              <Combobox multiple pills searchable label="Fields to Store" disabled={disabled} value={queried} options={object.fields.map((f) => ({ value: f.name, label: f.label, description: f.name })).sort((a, b) => a.label.localeCompare(b.label))} onChange={(v) => change({ ...node, queriedFields: v.includes('Id') ? v : ['Id', ...v] })} />
            ) : null}
            {store === 'variable' ? <Checkbox label="When no records are returned, set specified variables to null" disabled={disabled} checked={node['assignNullValuesIfNoRecordsFound'] === true} onChange={(v) => change({ ...node, assignNullValuesIfNoRecordsFound: v })} /> : null}
          </section>
        </>
      ) : null}
    </>
  );
}

function Limit({ node, disabled, change }: Pick<NodeEdit, 'node' | 'disabled' | 'change'>) {
  const limit = node['limit'];
  if (isObject(limit)) return <ValueInput label="Maximum Number of Records" type={{ type: 'int', collection: false }} disabled={disabled} value={limit} onChange={(v) => change(put(node, 'limit', v))} />;
  return <Input type="number" label="Maximum Number of Records" hint="Leave blank for all records." min={1} disabled={disabled} value={typeof limit === 'number' ? limit : null} onChange={(v) => change(put(node, 'limit', v ?? undefined), 'limit')} />;
}

/** Record variables and what elements found, for a whole record in one go. */
const isWholeRecord = (many: boolean | null) => (t: { readonly type: string; readonly collection: boolean }): boolean => t.type === 'record' && (many === null || t.collection === many);

export function CreateRecordsPanel({ node, disabled, change }: NodeEdit) {
  const name = text(node['object']);
  const object = useObject(name);
  const { scope } = useEditor();
  const reference = text(node['inputReference']);
  const manual = !('inputReference' in node);
  const many = !manual && reference !== '' && scope.typeOf(reference).collection;
  const values = objects(node['inputAssignments']);
  const match = matchOf(node);
  const matching = match !== null;
  const NO_MATCH = { operationOneMatchingRecord: undefined, operationMultMatchingRecords: undefined, operationMultipleMatchingRecords: undefined, filterLogic: undefined, filters: undefined };
  const start = (next: string): void => {
    const needed = scope.catalog.find(next);
    change(patch(node, { object: next, ...(matching && { filterLogic: 'and', filters: [] }), inputAssignments: (needed ? requiredFields(needed) : []).map((f): JsonObject => ({ field: f.name })) }));
  };
  return (
    <>
      <section className="fb-part lb-form">
        <RadioGroup label="How to set record field values" disabled={disabled} value={manual ? 'manual' : 'record'} options={[{ value: 'record', label: 'From a record variable' }, { value: 'manual', label: 'Manually' }]}
          onChange={(v) => change(v === 'manual' ? patch(node, { inputReference: undefined, object: '', inputAssignments: [], storeOutputAutomatically: true }) : patch(node, { inputReference: '', object: undefined, inputAssignments: undefined, storeOutputAutomatically: undefined, assignRecordIdToReference: undefined, ...NO_MATCH }))} />
        {manual ? <ObjectInput label="Object" value={name} disabled={disabled} onChange={start} />
          : <ReferenceInput label="Record or Record Collection" required value={reference} disabled={disabled} accepts={isWholeRecord(null)} onChange={(v) => change({ ...node, inputReference: v })} hint={many ? 'All records of the collection are created at once.' : undefined} />}
      </section>
      {manual && object ? (
        <>
          <section className="fb-part lb-form">
            <h3>Check for Matching Records</h3>
            <Checkbox label="Check for Matching Records" helpText={`Looks for a ${object.def.label.toLowerCase()} that is there already before it creates one.`} disabled={disabled} checked={matching}
              onChange={(v) => change(patch(node, v ? { operationOneMatchingRecord: 'UpdateMatchingRecord', operationMultipleMatchingRecords: 'UpdateLatestRecord', filterLogic: 'and', filters: [] } : NO_MATCH))} />
            {match ? (
              <>
                <Filters holder={node} object={name} disabled={disabled} must label="Condition Requirements to Find Matching Records" onChange={change} />
                <p className="lb-weak">A condition whose value is blank finds no matching record, so a new one is created.</p>
                <RadioGroup label="If One Matching Record Is Found" disabled={disabled} value={match.one === 'skip' ? 'SkipMatchingRecord' : 'UpdateMatchingRecord'} onChange={(v) => change({ ...node, operationOneMatchingRecord: v })}
                  options={[{ value: 'UpdateMatchingRecord', label: 'Update the matching record' }, { value: 'SkipMatchingRecord', label: 'Skip the matching record' }]} />
                <RadioGroup label="If Multiple Matching Records Are Found" disabled={disabled} value={match.several === 'skip' ? 'SkipAllRecords' : 'UpdateLatestRecord'} onChange={(v) => change({ ...node, [severalName(node)]: v })}
                  options={[{ value: 'UpdateLatestRecord', label: 'Update the most recently modified matching record' }, { value: 'SkipAllRecords', label: 'Skip all matching records' }]} />
              </>
            ) : null}
          </section>
          <section className="fb-part"><h3>Set Field Values for the {object.def.label}</h3><FieldValues items={values} object={name} right="createable" disabled={disabled} onChange={(v) => change({ ...node, inputAssignments: [...v] })} /></section>
          <section className="fb-part lb-form">
            <Checkbox label="Manually assign variables" disabled={disabled} checked={'assignRecordIdToReference' in node} onChange={(v) => change(patch(node, { assignRecordIdToReference: v ? '' : undefined, storeOutputAutomatically: !v }))} />
            {'assignRecordIdToReference' in node ? <ReferenceInput label={`Variable for the ${object.def.label} ID`} value={text(node['assignRecordIdToReference'])} disabled={disabled} accepts={(t, path) => !t.collection && t.type !== 'record' && scope.program.resources.get(path)?.kind === 'variables'} onChange={(v) => change({ ...node, assignRecordIdToReference: v })} /> : null}
          </section>
        </>
      ) : null}
    </>
  );
}

export function UpdateRecordsPanel({ node, disabled, change }: NodeEdit) {
  const { scope, body } = useEditor();
  const name = text(node['object']);
  const reference = text(node['inputReference']);
  const byReference = 'inputReference' in node;
  // Changing the triggering record: the reference is the record, and the fields are set here.
  const triggering = byReference && reference === '$Record' && 'inputAssignments' in node;
  const how = !byReference ? 'criteria' : triggering ? 'trigger' : 'record';
  const trigger = scope.objectOf('$Record');
  // A record that is being deleted can't be updated.
  const canTrigger = trigger && body['processType'] !== 'Flow' && startOf(body)['recordTriggerType'] !== 'Delete';
  const choose = (v: string): void => change(v === 'criteria' ? patch(node, { inputReference: undefined, object: '', filterLogic: 'and', filters: [], inputAssignments: [] })
    : v === 'trigger' ? patch(node, { inputReference: '$Record', object: undefined, filterLogic: undefined, filters: undefined, inputAssignments: [] })
      : patch(node, { inputReference: '', object: undefined, filterLogic: undefined, filters: undefined, inputAssignments: undefined }));
  const object = how === 'trigger' ? trigger ?? '' : name;
  const setFields = (v: readonly JsonObject[]): void => change({ ...node, inputAssignments: [...v] });
  return (
    <>
      <section className="fb-part lb-form">
        <RadioGroup label="How to Find Records to Update and Set Their Values" disabled={disabled} value={how} onChange={choose}
          options={[...(trigger && (canTrigger || how === 'trigger') ? [{ value: 'trigger', label: `Use the ${scope.objectLabel(trigger).toLowerCase()} record that triggered the automation` }] : []), { value: 'record', label: 'Use the IDs and all field values from a record or record collection' }, { value: 'criteria', label: 'Specify conditions to identify records, and set fields individually' }]} />
        {how === 'record' ? <ReferenceInput label="Record or Record Collection" required value={reference} disabled={disabled} accepts={isWholeRecord(null)} onChange={(v) => change({ ...node, inputReference: v })} /> : null}
        {how === 'criteria' ? <ObjectInput label="Update Records of This Object Type" value={name} disabled={disabled} onChange={(v) => change({ ...node, object: v, filters: [], inputAssignments: [] })} /> : null}
      </section>
      {how === 'criteria' && name ? <section className="fb-part"><h3>Filter {scope.objectLabel(name)} Records</h3><Filters holder={node} object={name} disabled={disabled} must onChange={change} /></section> : null}
      {how === 'trigger' && object ? (
        <section className="fb-part"><h3>Set Filter Conditions</h3>
          <Filters holder={node} object={object} disabled={disabled} label="Condition Requirements to Update Record" noneLabel="None - Always Update Record" onChange={(next, key) => change(objects(next['filters']).length ? next : patch(next, { filters: undefined, filterLogic: undefined }), key)} /></section>
      ) : null}
      {how !== 'record' && object ? <section className="fb-part"><h3>Set Field Values for the {scope.objectLabel(object)} Records</h3><FieldValues items={objects(node['inputAssignments'])} object={object} right="updateable" disabled={disabled} onChange={setFields} /></section> : null}
    </>
  );
}

export function DeleteRecordsPanel({ node, disabled, change }: NodeEdit) {
  const { scope } = useEditor();
  const name = text(node['object']);
  const byReference = 'inputReference' in node;
  return (
    <>
      <section className="fb-part lb-form">
        <RadioGroup label="How to Find Records to Delete" disabled={disabled} value={byReference ? 'record' : 'criteria'} options={[{ value: 'record', label: 'Use the IDs stored in a record variable or record collection variable' }, { value: 'criteria', label: 'Specify conditions' }]}
          onChange={(v) => change(v === 'record' ? patch(node, { inputReference: '', object: undefined, filterLogic: undefined, filters: undefined }) : patch(node, { inputReference: undefined, object: '', filterLogic: 'and', filters: [] }))} />
        {byReference ? <ReferenceInput label="Record or Record Collection" required value={text(node['inputReference'])} disabled={disabled} accepts={isWholeRecord(null)} onChange={(v) => change({ ...node, inputReference: v })} />
          : <ObjectInput label="Delete Records of This Object Type" value={name} disabled={disabled} onChange={(v) => change({ ...node, object: v, filters: [] })} />}
      </section>
      {!byReference && name ? <section className="fb-part"><h3>Filter {scope.objectLabel(name)} Records</h3><Filters holder={node} object={name} disabled={disabled} must onChange={change} /></section> : null}
    </>
  );
}
