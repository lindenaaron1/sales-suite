import { useEffect, useRef } from 'react';
import type { DescribeView } from '../../../../packages/platform/src/api.js';
import type { FieldDef } from '../../../../packages/platform/src/contracts.js';
import { controllingOf, controllingValue, isOffered, keepOffered, offeredValues } from '../../../../packages/platform/src/field-rules.js';
import { Combobox, DualListbox, joinMulti, splitMulti, type FieldProps } from '../../ui';
import type { Draft } from './draft';

interface ChoicesProps extends FieldProps { readonly describe: DescribeView; readonly field: FieldDef; readonly draft: Draft }

/** The values a picklist offers now, or null for all of them. When the field it depends on changes, a value that no longer fits is taken out. */
function useOffered({ describe, field, draft }: Pick<ChoicesProps, 'describe' | 'field' | 'draft'>): ReadonlySet<string> | null {
  const offered = offeredValues(field, describe.fields, (name) => draft.values[name]);
  const controlling = controllingOf(field, describe.fields);
  const now = controlling && controllingValue(controlling, draft.values[controlling.name]);
  const before = useRef(now);
  const { set } = draft;
  const value = draft.values[field.name];
  useEffect(() => {
    if (before.current === now) return;
    before.current = now;
    if (offered && !isOffered(value, offered)) set(field.name, keepOffered(value, offered));
  }, [now, offered, value, set, field.name]);
  return offered;
}

/** What can be chosen. A value that was switched off later, or that doesn't fit the controlling field any more, stays on the records that have it. */
export function optionsOf(field: FieldDef, offered: ReadonlySet<string> | null, chosen: readonly string[]): readonly { readonly value: string; readonly label: string }[] {
  const shown = (field.picklist ?? []).filter((p) => p.active !== false && (!offered || offered.has(p.value))).map((p) => ({ value: p.value, label: p.label }));
  const kept = chosen.filter((value) => !shown.some((o) => o.value === value)).map((value) => ({ value, label: field.picklist?.find((p) => p.value === value)?.label ?? value }));
  return [...shown, ...kept];
}

export function Picklist({ field, draft, describe, ...base }: ChoicesProps) {
  const value = draft.values[field.name] ?? null;
  const offered = useOffered({ describe, field, draft });
  const nothing = offered?.size === 0;
  return <Combobox {...base} required={base.required && !nothing} disabled={base.disabled || (nothing && !value)} options={optionsOf(field, offered, typeof value === 'string' && value ? [value] : [])} value={typeof value === 'string' ? value : null} onChange={(v) => draft.set(field.name, v)} noneOption={!base.required || nothing || value === null} />;
}

export function MultiPicklist({ field, draft, describe, ...base }: ChoicesProps) {
  const value = String(draft.values[field.name] ?? '');
  const offered = useOffered({ describe, field, draft });
  const nothing = offered?.size === 0;
  return <DualListbox {...base} required={base.required && !nothing} disabled={base.disabled || (nothing && !value)} value={splitMulti(value)} onChange={(v) => draft.set(field.name, joinMulti(v))} selectedLabel="Chosen" reorder={false} options={optionsOf(field, offered, splitMulti(value))} />;
}
