import { Checkbox, Combobox, DualListbox, Input, Textarea } from '../../../ui';
import { itemsOf, partsOf, setColumns, setProperty, textOf, type ComponentInstance, type PageBody, type PropertyDef } from '../../engine';
import { ActionPicker, ActionsInput } from './ActionsInput';
import { DesignChoice, FieldChoice, FlowChoice, FlowInputs, ObjectChoice, ObjectChoices } from './choices';
import { LaunchItems } from './LaunchItems';
import { LabelInput, PartsInput } from './PartsInput';
import { FieldList, ParentRecord, RelatedField, RelatedFields, RelatedFilters, RelatedList } from './RelatedInputs';
import { RichTextInput } from './RichTextInput';

export interface PropertyInputProps {
  readonly def: PropertyDef;
  readonly component: ComponentInstance;
  readonly page: PageBody;
  readonly onChange: (next: PageBody, key?: string) => void;
  readonly onSelect: (id: string) => void;
  /** After someone tried to save: say what is missing. */
  readonly tried: boolean;
  readonly disabled: boolean;
}

const OF_THE_LIST = ['relatedListFieldAliases', 'sortFieldAlias', 'adminFilters'];
/** What belongs to the old choice goes when another one is made: a list view of another object, the inputs of another automation. */
const BELONG_TO: Readonly<Record<string, readonly string[]>> = {
  entityName: ['filterName'], flowName: ['flowArguments'], relatedListApiName: OF_THE_LIST, parentFieldApiName: ['relatedListApiName', ...OF_THE_LIST], lookupFieldName: ['updateQuickActionName', 'createQuickActionName'],
};

/** One property of a component, by its kind in the page engine's catalogue. */
export function PropertyInput(props: PropertyInputProps) {
  const { def, component, page, onChange, tried, disabled } = props;
  const id = component.identifier;
  const value = textOf(component, def.name);
  const items = itemsOf(component, def.name).map((i) => i.value);
  const from = textOf(component, def.dependsOn ?? '');

  const keep = (to: string | boolean | number | readonly string[] | null): void => onChange(setProperty(page, id, def.name, to), `${id}.${def.name}`);
  const changeTo = (to: string | null): PageBody => {
    const old = component.componentInstanceProperties.map((p) => p.name).filter((name) => BELONG_TO[def.name]?.includes(name));
    return old.reduce((p, name) => setProperty(p, id, name, null), setProperty(page, id, def.name, to));
  };
  const swap = (to: string | null): void => onChange(changeTo(to));

  // A property that isn't kept in the page reads as its usual value, so emptied words are kept as empty.
  const none = def.default ? '' : null;
  const missing = tried && def.required && !value && items.length === 0 ? 'Complete this field.' : null;
  const shared = { label: def.label, required: def.required, helpText: def.help, error: missing, disabled };
  const one = { ...shared, value: value || null, onChange: keep };

  switch (def.kind) {
    case 'text': return <Input {...shared} value={value} maxLength={255} onChange={(v) => keep(v || none)} />;
    case 'longText': return <Textarea {...shared} value={value} onChange={(v) => keep(v || none)} />;
    case 'richText': return <RichTextInput {...shared} value={value} onChange={keep} />;
    case 'number': return <Input {...shared} type="number" scale={0} min={def.min} max={def.max} value={value === '' ? null : Number(value)} onChange={keep} />;
    case 'checkbox': return <Checkbox label={def.label} helpText={def.help} disabled={disabled} checked={value === 'true'} onChange={keep} />;
    case 'select': return <Combobox {...one} options={def.choices ?? []} placeholder={def.choices?.length ? undefined : 'None to choose from'} />;
    case 'multiSelect': return <Combobox {...shared} multiple pills options={def.choices ?? []} value={items} onChange={keep} />;
    case 'choiceList': return <DualListbox {...shared} rows={6} availableLabel="Available" selectedLabel="Shown" options={def.choices ?? []} value={items} onChange={keep} />;
    case 'object': return <ObjectChoice {...one} onChange={swap} />;
    case 'objects': return <ObjectChoices {...shared} value={items} onChange={keep} />;
    case 'listView': return <DesignChoice {...one} kind="listView" object={from || null} waitFor="Choose an object first" />;
    case 'report': return <DesignChoice {...one} kind="report" />;
    case 'dashboard': return <DesignChoice {...one} kind="dashboard" />;
    case 'flow': return <FlowChoice {...one} onChange={swap} />;
    case 'flowInputs': return <FlowInputs flow={from} hasRecord={page.type === 'RecordPage'} value={items} disabled={disabled} onChange={keep} />;
    case 'field': return <FieldChoice {...one} object={page.sobjectType} lookups={false} />;
    case 'fieldList': return <FieldList {...shared} object={def.object ?? page.sobjectType ?? null} max={def.max} value={items} onChange={keep} />;
    case 'lookupField': return <FieldChoice {...one} object={page.sobjectType} lookups />;
    case 'parentRecord': return <ParentRecord {...one} object={page.sobjectType} onChange={swap} />;
    case 'relatedList': return (
      <RelatedList {...one} component={component} page={page} dependsOn={def.dependsOn ?? ''}
        onChange={(v, label, fields) => onChange(component.componentName === 'lst:dynamicRelatedList' ? setProperty(setProperty(changeTo(v), id, 'relatedListLabel', label), id, 'relatedListFieldAliases', fields) : changeTo(v))} />
    );
    case 'relatedFields': return <RelatedFields {...shared} list={from} max={def.max ?? 10} value={items} onChange={keep} />;
    case 'relatedField': return <RelatedField {...one} list={from} />;
    case 'relatedFilters': return <RelatedFilters label={def.label} list={from} value={items} disabled={disabled} onChange={keep} />;
    case 'actions': return (
      <ActionsInput label={def.label} component={component} name={def.name} object={def.dependsOn ? from.split('.')[0] || null : page.sobjectType} ruleObject={page.sobjectType} disabled={disabled}
        onChange={(list) => onChange(setProperty(page, id, def.name, list))} />
    );
    case 'action': return <ActionPicker {...one} object={page.sobjectType} />;
    case 'updateAction': return <ActionPicker {...one} type="Update" object={from ? { of: page.sobjectType, path: from } : null} />;
    case 'createAction': return <ActionPicker {...one} type="Create" object={from ? { of: page.sobjectType, path: from } : null} />;
    case 'parts': return component.componentName === 'flexipage:fieldSection' ? (
      <Combobox label={def.label} disabled={disabled} options={[{ value: '1', label: 'One Column' }, { value: '2', label: 'Two Columns' }]} value={String(partsOf(page, component).length)} onChange={(v) => v && onChange(setColumns(page, id, v === '1' ? 1 : 2))} />
    ) : <PartsInput {...props} />;
    case 'part': {
      const parts = partsOf(page, component);
      return <Combobox {...shared} noneOption placeholder={component.componentName === 'flexipage:accordion' ? '<First Section>' : '<First Tab>'} options={parts.map((p) => ({ value: p.identifier, label: p.label }))} value={parts.find((p) => p.identifier === value || p.title === value)?.identifier ?? null} onChange={keep} />;
    }
    case 'label': return <LabelInput key={id} {...shared} standard={component.componentName !== 'flexipage:fieldSection'} value={value} onChange={keep} />;
    case 'launchItems': return <LaunchItems label={def.label} max={def.max ?? 20} value={items} disabled={disabled} onChange={keep} />;
    case 'fields': return <p className="lb-weak">{def.max === 1 ? 'Drag one field from the Fields tab to the name on the canvas.' : `Drag fields from the Fields tab to the strip under the name on the canvas${def.max ? `, up to ${def.max}` : ''}.`}</p>;
    case 'hidden': return null;
  }
}
