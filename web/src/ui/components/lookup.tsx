import { useEffect, useRef, useState } from 'react';
import { cx } from '../core/cx';
import { ButtonGlyph, Icon, type IconName } from '../icons/Icon';
import { PillRow } from './combobox';
import { FormElement, useField, type FieldProps } from './form-element';
import { Listbox, optionId, useListbox, type ListOption } from './listbox';
import { MenuButton } from './menu';

export interface LookupItem {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly icon?: IconName;
}

interface Shared extends FieldProps {
  /** What the list shows for the typed text. The caller searches; see onSearch. */
  readonly results: readonly LookupItem[];
  /** Called a moment after the person stops typing (two letters or more). */
  readonly onSearch: (text: string) => void;
  /** Shown under "Recent ..." before anything is typed. */
  readonly recent?: readonly LookupItem[];
  /** "Leads": used in "Search Leads..." and "Recent Leads". */
  readonly objectPlural: string;
  readonly loading?: boolean;
  /** Adds "+ New Lead" at the end of the list; several, one for each object, when the lookup points at more than one. */
  readonly newLabel?: string | readonly { readonly id: string; readonly label: string }[];
  /** `id`: which one of several. */
  readonly onNew?: (typed: string, id?: string) => void;
  /** The object switch at the left ("Pick an object"). */
  readonly objects?: ReadonlyArray<{ readonly id: string; readonly label: string; readonly icon: IconName }>;
  readonly object?: string;
  readonly onObjectChange?: (id: string) => void;
  readonly placeholder?: string;
  /** Adds "Show more results for ..." as the first row. */
  readonly onShowAll?: (typed: string) => void;
  readonly autoFocus?: boolean;
  /** Says that text was typed and nothing chosen, so that a form can refuse to save; null once that is over, and when the box goes. */
  readonly onProblem?: (problem: string | null) => void;
}
export interface SingleLookupProps extends Shared {
  readonly multiple?: false;
  readonly value: LookupItem | null;
  readonly onChange: (value: LookupItem | null) => void;
}
export interface MultiLookupProps extends Shared {
  readonly multiple: true;
  readonly value: readonly LookupItem[];
  readonly onChange: (value: LookupItem[]) => void;
}
export type LookupProps = SingleLookupProps | MultiLookupProps;

const NEW = ' new';
const ALL = ' all';

/** Finds another record: recent ones at first, matches while typing, and the chosen one as a box with an X. */
export function Lookup(props: LookupProps) {
  const { results, onSearch, recent = [], objectPlural, loading, newLabel, onNew, objects, object, onObjectChange, placeholder, onShowAll, autoFocus, onProblem, multiple, value, onChange, ...p } = props;
  const ids = useField(p);
  const listId = `${ids.id}-list`;
  const box = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const [typed, setTyped] = useState('');
  const search = useRef(onSearch);
  search.current = onSearch;
  const text = typed.trim();
  const searching = text.length >= 2;
  useEffect(() => {
    if (!searching) return;
    const t = setTimeout(() => search.current(text), 250);
    return () => clearTimeout(t);
  }, [text, searching, object]);
  const tell = useRef(onProblem);
  tell.current = onProblem;
  const unchosen = text !== '';
  useEffect(() => {
    if (!unchosen) return undefined;
    tell.current?.('Select an option from the picklist or remove the search term.');
    return () => tell.current?.(null);
  }, [unchosen]);

  const chosen: readonly LookupItem[] = props.multiple ? props.value : props.value ? [props.value] : [];
  const items = (searching ? results : recent).filter((r) => !props.multiple || !chosen.some((c) => c.id === r.id));
  const several = typeof newLabel === 'object' ? newLabel : [{ id: '', label: newLabel ?? 'New Record' }];
  const options: ListOption[] = [
    ...(onShowAll && searching ? [{ value: ALL, label: `Show more results for "${text}"`, icon: 'utility:search' as const }] : []),
    ...items.map((r) => ({ value: r.id, label: r.label, description: r.description, icon: r.icon })),
    ...(onNew ? several.map((n) => ({ value: `${NEW}${n.id}`, label: n.label, icon: 'utility:add' as const })) : []),
  ];
  const picked = useRef(false);
  const choose = (o: ListOption): void => {
    list.hide();
    picked.current = true;
    // What was typed stays in the box until a record is chosen: the window that opens now may be cancelled.
    if (o.value.startsWith(NEW)) { onNew?.(text, o.value.slice(NEW.length) || undefined); return; }
    if (o.value === ALL) { onShowAll?.(text); return; }
    const item = items.find((r) => r.id === o.value);
    if (!item) return;
    setTyped('');
    if (props.multiple) { props.onChange([...props.value, item]); input.current?.focus(); } else props.onChange(item);
  };
  const list = useListbox(options, { onChoose: choose, onClose: () => { picked.current = false; } });
  const single = !props.multiple ? props.value : null;
  const wasSingle = useRef(false);
  // After the X the person can type at once.
  useEffect(() => { if (wasSingle.current && !single) input.current?.focus(); wasSingle.current = false; }, [single]);
  // The box that had the focus is gone once a record is chosen, and the page would have none: a list's cell then never notices that it is left.
  const shownBox = useRef<HTMLInputElement | null>(null);
  const singleId = single?.id;
  useEffect(() => {
    if (!singleId) return;
    setTyped('');
    if (picked.current && document.activeElement === document.body) shownBox.current?.focus();
    picked.current = false;
  }, [singleId]);

  const field = single ? (
    <div className="slds-combobox__form-element slds-input-has-icon slds-input-has-icon_left-right" role="none">
      {single.icon ? <Icon name={single.icon} size="small" className="slds-combobox__input-entity-icon" /> : null}
      <input ref={shownBox} id={ids.id} type="text" className={cx('slds-input slds-combobox__input slds-combobox__input-value', !single.icon && 'sf-no-entity-icon')} readOnly value={single.label} title={single.label} disabled={p.disabled}
        onKeyDown={(e) => { if (!p.disabled && (e.key === 'Backspace' || e.key === 'Delete')) { wasSingle.current = true; if (!props.multiple) props.onChange(null); } }} />
      {p.disabled ? null : (
        <button type="button" className="slds-button slds-button_icon slds-input__icon slds-input__icon_right" title="Clear Selection" onClick={() => { wasSingle.current = true; if (!props.multiple) props.onChange(null); }}>
          <ButtonGlyph name="utility:close" /><span className="slds-assistive-text">Clear {p.label} Selection</span>
        </button>
      )}
    </div>
  ) : (
    <div className="slds-combobox__form-element slds-input-has-icon slds-input-has-icon_right" role="none">
      <input
        ref={input} id={ids.id} type="text" role="combobox" aria-haspopup="listbox" aria-expanded={list.open} aria-controls={list.open ? listId : undefined} aria-autocomplete="list"
        aria-activedescendant={list.open && list.active >= 0 ? optionId(listId, list.active) : undefined} aria-describedby={ids.describedBy} aria-invalid={ids.invalid} aria-required={p.required}
        className="slds-input slds-combobox__input" autoComplete="off" disabled={p.disabled} placeholder={placeholder ?? `Search ${objectPlural}...`} value={typed} autoFocus={autoFocus}
        onChange={(e) => { setTyped(e.target.value); list.show(); }} onClick={list.show} onBlur={list.hide}
        onKeyDown={(e) => {
          if (list.onKey(e)) return;
          if (e.key === 'Backspace' && typed === '' && props.multiple && chosen.length) props.onChange(chosen.slice(0, -1));
        }}
      />
      <Icon name="utility:search" size="x-small" className="slds-input__icon slds-input__icon_right" />
    </div>
  );
  const current = objects?.find((o) => o.id === object) ?? objects?.[0];
  return (
    <FormElement {...p} ids={ids}>
      {props.multiple && chosen.length > 0 ? <PillRow label={`Selected ${objectPlural}`} items={chosen} onRemove={p.disabled ? undefined : (id) => props.onChange(chosen.filter((c) => c.id !== id))} /> : null}
      <div ref={box} className={cx('slds-combobox_container', objects && !single && 'sf-lookup_objects')}>
        {objects && current && !single ? (
          <MenuButton className="sf-lookup-object" align="start" icon={current.icon.startsWith('utility:') ? current.icon : 'utility:standard_objects'} more label={`Pick an object. Current selection: ${current.label}`}
            items={objects.map((o) => ({ id: o.id, label: o.label, icon: o.icon, checked: o.id === current.id }))} onSelect={onObjectChange} />
        ) : null}
        <div className={cx('slds-combobox slds-dropdown-trigger slds-dropdown-trigger_click', list.open && 'slds-is-open')}>{field}</div>
      </div>
      <Listbox
        id={listId} label={p.label} open={list.open && !single} anchor={box} options={options} active={list.active} selected={[]} entity loading={searching && loading} markText={searching ? text : undefined}
        empty={searching ? 'No results.' : 'Type to search.'} onHover={list.setActive} onChoose={choose} onClose={list.hide}
        before={!searching && recent.length > 0 ? <div className="slds-listbox__option-header sf-listbox-title">Recent {objectPlural}</div> : null}
      />
    </FormElement>
  );
}
