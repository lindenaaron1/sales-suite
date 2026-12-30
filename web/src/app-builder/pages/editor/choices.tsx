import { Checkbox, Combobox, Input, type ListOption } from '../../../ui';
import { partName } from '../../designs/names';
import { useDescribe, useDesigns, useSession } from '../../frame/context';
import { pathTo } from '../../frame/routes';

export interface ChoiceProps {
  readonly label: string;
  readonly required?: boolean;
  readonly helpText?: string;
  readonly error?: string | null;
  readonly disabled?: boolean;
  readonly value: string | null;
  readonly onChange: (value: string | null) => void;
}
export type ManyProps = Omit<ChoiceProps, 'value' | 'onChange'> & { readonly value: readonly string[]; readonly onChange: (value: string[]) => void };

export function useObjectOptions(): readonly ListOption[] {
  return useSession().objects.map((o) => ({ value: o.name, label: o.label })).sort((a, b) => a.label.localeCompare(b.label));
}
export const ObjectChoice = (props: ChoiceProps) => <Combobox {...props} searchable placeholder="Search objects..." options={useObjectOptions()} />;
export const ObjectChoices = (props: ManyProps) => <Combobox {...props} multiple pills searchable placeholder="Select..." options={useObjectOptions()} />;

interface DesignChoiceProps extends ChoiceProps {
  readonly kind: 'listView' | 'report' | 'dashboard';
  readonly object?: string | null;
  /** What the box says until there is an object. */
  readonly waitFor?: string;
}
export function DesignChoice({ kind, object, waitFor, ...props }: DesignChoiceProps) {
  const ready = waitFor === undefined || Boolean(object);
  const designs = useDesigns(ready ? kind : null, object).data ?? [];
  const options = designs.map((d) => ({ value: kind === 'listView' ? partName(d.name) : d.name, label: d.label }));
  return <Combobox {...props} searchable={options.length > 8} placeholder={ready ? 'Select...' : waitFor} options={options} />;
}

interface FlowBody {
  readonly processType?: string;
  readonly variables?: readonly { readonly name: string; readonly dataType: string; readonly isInput?: boolean }[];
}

export function FlowChoice(props: ChoiceProps) {
  const flows = useDesigns<FlowBody>('flow').data ?? [];
  const options = flows.filter((f) => f.body.processType === 'Flow' && (f.activeVersion !== null || f.name === props.value)).map((f) => ({ value: f.name, label: f.label }));
  return (
    <>
      <Combobox {...props} searchable options={options} />
      {props.value ? <a href={pathTo('automations', props.value)} target="_blank" rel="opener">Edit Automation<span className="slds-assistive-text"> (opens in a new window)</span></a> : null}
    </>
  );
}

const RECORD_ID = '{!Record.Id}';

export interface FlowInputsProps {
  readonly flow: string;
  readonly hasRecord: boolean;
  /** `name=value`, or `name={!Record.Id}`. */
  readonly value: readonly string[];
  readonly disabled: boolean;
  readonly onChange: (value: readonly string[]) => void;
}
/** One input for each variable the automation takes. */
export function FlowInputs({ flow, hasRecord, value, disabled, onChange }: FlowInputsProps) {
  const flows = useDesigns<FlowBody>(flow ? 'flow' : null);
  const variables = flows.data?.find((f) => f.name === flow)?.body.variables?.filter((v) => v.isInput) ?? [];
  const given = new Map(value.map((v) => [v.slice(0, v.indexOf('=')), v.slice(v.indexOf('=') + 1)]));
  const set = (name: string, to: string): void => {
    const next = new Map(given);
    if (to) next.set(name, to);
    else next.delete(name);
    onChange([...next].map(([n, v]) => `${n}=${v}`));
  };
  return variables.map(({ name, dataType }) => {
    const now = given.get(name) ?? '';
    const passes = now === RECORD_ID;
    return (
      <div key={name}>
        {dataType === 'Boolean' ? <Checkbox label={name} disabled={disabled} checked={now === 'true'} onChange={(on) => set(name, on ? 'true' : '')} /> : <Input label={name} disabled={disabled || passes} value={now} onChange={(to) => set(name, to)} />}
        {hasRecord && dataType === 'String' ? <Checkbox label="Pass record ID into this variable" disabled={disabled} checked={passes} onChange={(on) => set(name, on ? RECORD_ID : '')} /> : null}
      </div>
    );
  });
}

export function FieldChoice({ object, lookups, ...props }: ChoiceProps & { readonly object: string | null; readonly lookups: boolean }) {
  const fields = useDescribe(object)?.fields ?? [];
  const options = fields.filter((f) => !lookups || f.type === 'reference').map((f) => ({ value: f.name, label: f.label })).sort((a, b) => a.label.localeCompare(b.label));
  return <Combobox {...props} searchable placeholder="Search fields..." options={options} />;
}
