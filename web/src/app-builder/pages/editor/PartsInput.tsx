import { useState } from 'react';
import { Button, ButtonIcon, Combobox, Input, SortableList } from '../../../ui';
import { addPart, findItem, PART_LABELS, partsOf, partLabel, removeItem, sectionLabel, type PageBody, type Part } from '../../engine';
import type { PropertyInputProps } from './PropertyInput';

/** The tabs of a tab set or the sections of an accordion: sort, open, delete, add. */
export function PartsInput({ def, component, page, onChange, onSelect, disabled }: PropertyInputProps) {
  const parts = partsOf(page, component);
  const one = component.componentName === 'flexipage:accordion' ? 'section' : 'tab';
  const add = (): void => {
    const next = addPart(page, component.identifier);
    const added = partsOf(next, findItem(next, component.identifier)!.component!).at(-1);
    onChange(next);
    if (added) onSelect(added.identifier);
  };
  return (
    <div>
      <h4 className="lb-group">{def.label}</h4>
      <SortableList<Part> label={def.label} className="lb-rows" items={parts} itemId={(p) => p.identifier} itemLabel={(p) => p.label} onReorder={(next) => onChange(reordered(page, parts, next))}
        render={(p, drag) => (
          <li {...drag.itemProps} className="lb-row">
            {disabled ? null : <ButtonIcon {...drag.handleProps} data-dnd-handle="" icon="utility:drag_and_drop" size="small" label={`Sort ${p.label}`} />}
            <button type="button" className="lb-row-link" onClick={() => onSelect(p.identifier)}>{p.label}</button>
            {disabled ? null : <ButtonIcon icon="utility:close" size="small" label={`Delete ${one} ${p.label} and the components it contains`} onClick={() => onChange(removeItem(page, p.identifier))} />}
          </li>
        )} />
      {disabled ? null : <Button onClick={add}>{one === 'tab' ? 'Add Tab' : 'Add Section'}</Button>}
    </div>
  );
}

/** The parts stay the same things; only their order in the facet changes. */
export function reordered(page: PageBody, parts: readonly Part[], next: readonly Part[]): PageBody {
  const facet = parts[0] && findItem(page, parts[0].identifier)?.region;
  if (!facet) return page;
  return {
    ...page,
    flexiPageRegions: page.flexiPageRegions.map((r) => (r.name !== facet ? r : { ...r, itemInstances: next.flatMap((p) => r.itemInstances.find((i) => i.componentInstance?.identifier === p.identifier) ?? []) })),
  };
}

const CUSTOM = 'custom words';
const STANDARD = [{ value: CUSTOM, label: 'Custom' }, ...Object.entries(PART_LABELS).map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label))];

interface LabelInputProps {
  readonly label: string;
  /** Offers the usual names first. */
  readonly standard: boolean;
  readonly value: string;
  readonly required?: boolean;
  readonly helpText?: string;
  readonly error?: string | null;
  readonly disabled?: boolean;
  readonly onChange: (value: string) => void;
}
/** One of the usual names, or "Custom" and one's own words. */
export function LabelInput({ standard, value, onChange, ...props }: LabelInputProps) {
  const [own, setOwn] = useState(!(value in PART_LABELS));
  if (!standard) return <Input {...props} value={sectionLabel(value)} maxLength={80} onChange={onChange} />;
  return (
    <>
      <Combobox {...props} error={null} options={STANDARD} value={own ? CUSTOM : value} onChange={(v) => { setOwn(v === CUSTOM); if (v && v !== CUSTOM) onChange(v); else onChange(partLabel(value)); }} />
      {own ? <Input label="Custom Label" required disabled={props.disabled} error={props.error ?? (value ? null : 'Complete this field.')} value={value} maxLength={80} onChange={onChange} /> : null}
    </>
  );
}
