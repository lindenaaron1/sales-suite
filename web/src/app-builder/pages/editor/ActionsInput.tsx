import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Button, ButtonIcon, Combobox, Popover, SortableList } from '../../../ui';
import { itemsOf, type ComponentInstance, type ComponentProperty, type ListItem, type VisibilityRule } from '../../engine';
import { useDescribe } from '../../frame/context';
import { pathTo } from '../../frame/routes';
import { Visibility } from '../../visibility/Visibility';
import type { ChoiceProps } from './choices';
import { useActionChoices, useActions } from './preview';
import { parentObjectOf } from './RelatedInputs';

type ValueList = NonNullable<ComponentProperty['valueList']>;

interface ActionsInputProps {
  readonly label: string;
  readonly component: ComponentInstance;
  readonly name: string;
  /** Whose actions are offered. */
  readonly object: string | null;
  /** Whose fields a visibility filter may look at: the page's own object. */
  readonly ruleObject: string | null;
  readonly disabled: boolean;
  readonly onChange: (list: ValueList) => void;
}
/** Dynamic actions: the buttons in their order, each with its own filters. */
export function ActionsInput({ label, component, name, object, ruleObject, disabled, onChange }: ActionsInputProps) {
  const choices = useActionChoices(object);
  const items = itemsOf(component, name);
  const [editing, setEditing] = useState<string | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const labelOf = (value: string): string => choices.find((c) => c.name === value)?.label ?? value;
  const keep = (next: readonly ListItem[]): void => onChange({ valueListItems: next });
  const NEW = '';
  const now = items.find((i) => i.value === editing);
  return (
    <div>
      <h4 className="lb-group">{label}</h4>
      <SortableList<ListItem> label={label} className="lb-rows" items={items} itemId={(i) => i.value} itemLabel={(i) => labelOf(i.value)} onReorder={keep}
        render={(i, drag) => (
          <li {...drag.itemProps} className="lb-row">
            {disabled ? null : <ButtonIcon {...drag.handleProps} data-dnd-handle="" icon="utility:drag_and_drop" size="small" label={`Sort ${labelOf(i.value)}`} />}
            <button type="button" className="lb-row-link" onClick={(e) => { anchor.current = e.currentTarget; setEditing(i.value); }}>{labelOf(i.value)}</button>
            {i.visibilityRule ? <span className="lb-weak">Filtered</span> : null}
            {disabled ? null : <ButtonIcon icon="utility:close" size="small" label={`Delete ${labelOf(i.value)}`} onClick={() => keep(items.filter((x) => x.value !== i.value))} />}
          </li>
        )} />
      {disabled ? null : <Button onClick={(e) => { anchor.current = e.currentTarget; setEditing(NEW); }}>Add Action</Button>}
      {editing !== null ? (
        <ActionPopover key={editing} anchor={anchor} start={now ?? null} disabled={disabled} ruleObject={ruleObject} choices={choices.filter((c) => c.name === editing || !items.some((i) => i.value === c.name))} onClose={() => setEditing(null)}
          onDone={(item) => { keep(now ? items.map((i) => (i === now ? item : i)) : [...items, item]); setEditing(null); }} />
      ) : null}
    </div>
  );
}

interface ActionPopoverProps {
  readonly anchor: RefObject<HTMLElement | null>;
  readonly start: ListItem | null;
  readonly choices: ReturnType<typeof useActionChoices>;
  readonly ruleObject: string | null;
  readonly disabled: boolean;
  readonly onClose: () => void;
  readonly onDone: (item: ListItem) => void;
}
function ActionPopover({ anchor, start, choices, ruleObject, disabled, onClose, onDone }: ActionPopoverProps) {
  const [value, setValue] = useState<string | null>(start?.value ?? null);
  const [rule, setRule] = useState<VisibilityRule | null>(start?.visibilityRule ?? null);
  const [tried, setTried] = useState(false);
  const options = useMemo(() => choices.map((c) => ({ value: c.name, label: c.label, group: c.group })), [choices]);
  const done = (): void => { setTried(true); if (value) onDone({ value, visibilityRule: rule }); };
  return (
    <Popover open anchor={anchor} onClose={onClose} side="left" align="start" size="medium" label={start ? 'Action' : 'Add Action'} footer={<div className="lb-end">{disabled ? <Button onClick={onClose}>Close</Button> : <Button variant="brand" onClick={done}>Done</Button>}</div>}>
      <div className="lb-form">
        <Combobox label="Actions" required searchable disabled={disabled} placeholder="Search actions..." options={options} value={value} onChange={setValue} error={tried && !value ? 'Complete this field.' : null} />
        <Visibility title="Set Action Visibility" rule={rule} onChange={setRule} object={ruleObject} disabled={disabled} />
      </div>
    </Popover>
  );
}

interface ActionPickerProps extends ChoiceProps {
  /** The object by name, or a lookup of the page's object: `Record.Account`. */
  readonly object: string | null | { readonly of: string | null; readonly path: string };
  /** Only quick actions that make, or change, a record. */
  readonly type?: 'Update' | 'Create';
}
export function ActionPicker({ object, type, ...props }: ActionPickerProps) {
  const own = useDescribe(typeof object === 'object' && object ? object.of : null);
  const target = typeof object === 'object' && object ? parentObjectOf(own, object.path) : object;
  const { choices, reload } = useActions(target);
  // The new action is made in another browser tab: look again when the person comes back.
  useEffect(() => {
    if (!type) return undefined;
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [type, reload]);
  const options = choices.filter((c) => !type || c.body?.['type'] === type).map((c) => ({ value: c.name, label: c.label, ...(type ? {} : { group: c.group }) }));
  return (
    <>
      <Combobox {...props} searchable={options.length > 8} options={options} placeholder={target ? (options.length ? 'Select...' : 'No actions of this kind yet') : 'Choose the lookup field first'} noneOption={!props.required} />
      {type && !props.disabled ? <div><Button disabled={!target} onClick={() => target && window.open(pathTo('objects', target, 'actions', 'new'), '_blank')}>New {type} Action</Button></div> : null}
    </>
  );
}
