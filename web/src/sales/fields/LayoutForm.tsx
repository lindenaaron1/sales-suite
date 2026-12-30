import { useEffect, useRef, useState } from 'react';
import type { DescribeView, RecordView } from '../../../../packages/platform/src/api.js';
import type { RecordValues } from '../../../../packages/platform/src/contracts.js';
import { offeredValues } from '../../../../packages/platform/src/field-rules.js';
import { layoutSections, type LayoutBody, type LayoutSection } from '../../../../packages/platform/src/page-engine/index.js';
import { FormElement, Section, useField } from '../../ui';
import { PeoplePicker } from '../../team/PeoplePicker';
import { fieldNamed, useAllowed, useCrm, useLoad, useNewDesigns, useSession } from '../api/context';
import { partsOfField, type Draft } from './draft';
import { FieldInput } from './FieldInput';
import { FieldValue, Person } from './FieldValue';
import { isOwner, mayEdit } from './kinds';
import { isSubject, SubjectInput } from './SubjectInput';

export const CALCULATED = 'This field is calculated upon save';

/** The page layout of an object. Without one, every field a person may fill in, required ones first. */
export function useLayout(object: string, describe: DescribeView | null): readonly LayoutSection[] | null {
  const crm = useCrm();
  const { data, error, reload } = useLoad(object, () => crm.layout(object));
  useNewDesigns(reload);
  if (!describe || (!data && !error)) return null;
  const sections = layoutSections(data?.layout?.body as unknown as LayoutBody | undefined);
  if (sections.length) return sections;
  const parts = new Set(describe.fields.filter((f) => f.type === 'name' || f.type === 'address' || f.type === 'location').flatMap(partsOfField));
  const fields = describe.fields.filter((f) => mayEdit(describe, f, true) && !parts.has(f.name)).sort((a, b) => Number(b.required === true) - Number(a.required === true));
  const spots = fields.map((f) => ({ field: f.name, behavior: f.required ? 'required' as const : 'edit' as const }));
  const half = Math.ceil(spots.length / 2);
  return [{ label: 'Information', headingOnDetail: true, headingOnEdit: true, tabOrder: 'topDown', columns: [spots.slice(0, half), spots.slice(half)] }];
}

/** What has to be filled in when a page marks this field as required; nothing when the person can't fill it in. */
export function requiredParts(describe: DescribeView, name: string, isNew: boolean): readonly string[] {
  const field = fieldNamed(describe, name);
  if (!field || field.type === 'boolean' || field.type === 'address' || isOwner(describe, field) || !mayEdit(describe, field, isNew)) return [];
  return field.type === 'name' ? ['LastName'] : partsOfField(field);
}

/** Without the dependent picklists that offer nothing for these values: nobody could fill them in. */
export const answerable = (names: Iterable<string>, describe: DescribeView, values: RecordValues): readonly string[] =>
  [...names].filter((name) => { const field = fieldNamed(describe, name); return !field || offeredValues(field, describe.fields, (n) => values[n])?.size !== 0; });

/** The fields a save needs, by the layout and what is filled in. */
export function requiredOf(sections: readonly LayoutSection[], describe: DescribeView, isNew: boolean, values: RecordValues): readonly string[] {
  return answerable(sections.flatMap((s) => s.columns.flat()).flatMap(({ field: name, behavior }) => {
    const needed = name && behavior !== 'readonly' && (behavior === 'required' || fieldNamed(describe, name)?.required);
    return needed ? requiredParts(describe, name, isNew) : [];
  }), describe, values);
}

const OWNER_OF_LEAD = 'If you leave this as it is, the lead is yours, or goes to the next person where leads are given out in turn.';

export interface LayoutFormProps {
  readonly describe: DescribeView;
  readonly sections: readonly LayoutSection[];
  readonly draft: Draft;
  /** The record being changed; null for a new one. */
  readonly record: RecordView | null;
}
export function LayoutForm({ describe, sections, draft, record }: LayoutFormProps) {
  const session = useSession();
  const { team, program } = useAllowed();
  const isNew = record === null;
  const spot = ({ field: name, behavior }: LayoutSection['columns'][number][number], key: string) => {
    const field = name ? fieldNamed(describe, name) : undefined;
    if (!name || !field) return null;
    if (isNew && team && isOwner(describe, field) && program.transfer) return <PeoplePicker key={key} label={field.label} none={session.user.name} value={String(draft.values[name] ?? '') || null} error={draft.errors.fields[name] ?? null} hint={describe.name === 'Lead' ? OWNER_OF_LEAD : undefined} onChange={(id) => draft.set(name, id)} />;
    if (isOwner(describe, field)) return <Still key={key} label={field.label} helpText={field.helpText ?? undefined}><Person name={record?.display[name] ?? draft.names[name] ?? session.user.name} /></Still>;
    if (isSubject(describe.name, name) && behavior !== 'readonly' && mayEdit(describe, field, isNew)) return <SubjectInput key={key} draft={draft} object={describe.name} field={field} required={behavior === 'required' || field.required === true} />;
    if (behavior !== 'readonly' && mayEdit(describe, field, isNew)) return <FieldInput key={key} describe={describe} field={field} draft={draft} required={behavior === 'required'} recordId={record?.id} />;
    if (isNew) return null;
    const calculated = field.type === 'formula' || field.type === 'rollup' || field.computedBy !== undefined;
    return <Still key={key} label={field.label} helpText={field.helpText ?? undefined} hint={calculated ? CALCULATED : undefined}><FieldValue field={field} record={record} /></Still>;
  };
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A window focuses its first control, which may be a help icon; this starts in the first field.
    const frame = requestAnimationFrame(() => {
      const now = document.activeElement;
      if (now instanceof HTMLInputElement || now instanceof HTMLTextAreaElement) return;
      root.current?.querySelector<HTMLElement>('input:not([disabled]), textarea:not([disabled]), [role="combobox"]')?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div ref={root}>
      {sections.map((s, i) => {
        const columns = s.columns.map((c) => c.map((item, r) => spot(item, `${r}`)).filter((x) => x !== null));
        if (!columns.some((c) => c.length)) return null;
        const wide = columns.length > 1;
        const inRows = wide && s.tabOrder === 'leftRight';
        const fields = inRows
          ? <div className="dl-columns dl-columns_2 dl-form-columns">{Array.from({ length: Math.max(...columns.map((c) => c.length)) }, (_, r) => columns.map((c, n) => <div key={`${r}-${n}`}>{c[r]}</div>))}</div>
          : <div className={wide ? 'dl-columns dl-columns_2 dl-form-columns' : 'dl-columns dl-form-columns'}>{columns.map((c, n) => <div key={n} className="dl-column dl-form">{c}</div>)}</div>;
        return <div key={`${i}-${s.label}`} className="dl-form-section">{s.headingOnEdit ? <Section title={s.label}>{fields}</Section> : fields}</div>;
      })}
    </div>
  );
}

function Still({ label, helpText, hint, children }: { readonly label: string; readonly helpText?: string; readonly hint?: string; readonly children: React.ReactNode }) {
  const ids = useField({ hint });
  return <FormElement label={label} helpText={helpText} hint={hint && <em>{hint}</em>} ids={ids} kind="group"><div className="slds-form-element__static">{children}</div></FormElement>;
}

/** Remembers which sections a person folded. */
export function useFolded(): readonly [ReadonlySet<string>, (key: string, open: boolean) => void] {
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  return [folded, (key, open) => setFolded((was) => {
    const next = new Set(was);
    if (open) next.delete(key);
    else next.add(key);
    return next;
  })];
}
