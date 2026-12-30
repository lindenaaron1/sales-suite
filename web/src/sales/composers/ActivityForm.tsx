import { useEffect, useRef, useState } from 'react';
import type { DescribeView } from '../../../../packages/platform/src/api.js';
import type { JsonObject, RecordValues } from '../../../../packages/platform/src/contracts.js';
import type { LayoutSection } from '../../../../packages/platform/src/page-engine/index.js';
import { useUnsavedInTab } from '../../lib/unsaved';
import { Button, iconOr, InlineAlert, Input, inSentence, Lookup, useArea, useToast, type LookupItem } from '../../ui';
import { CrmError, messageOf } from '../api/client';
import { fieldNamed, objectNamed, useCrm, useFormCrm, useDescribe, useLoad, useSession, useTellChanges, type RecordRef } from '../api/context';
import { errorsOf, newValues, partsOfField, useDraft } from '../fields/draft';
import { ErrorSummary } from '../fields/EditFooter';
import { FieldInput } from '../fields/FieldInput';
import { mayEdit, objectOfId } from '../fields/kinds';
import { requiredOf } from '../fields/LayoutForm';
import { namesFor } from '../fields/names';
import { formLabel } from '../fields/activity-labels';
import { isSubject, SubjectInput } from '../fields/SubjectInput';
import { draftText } from '../lists/cells';
import { useNavigation } from '../nav/context';
import { sectionsOf } from '../record/action-layout';
import { Failed, Stencil } from '../ui/Stencil';
import type { ComposerAbout, ComposerKind } from './context';
import { InPlace, type ComposerPlace } from './Slot';

type Kind = Exclude<ComposerKind, 'email'>;
interface Shape { readonly object: 'Task' | 'Event' | 'Contact' | 'Opportunity'; readonly action: string }
/** The fields, their order and what is required come from the layout of each action. */
const SHAPES: Readonly<Record<Kind, Shape>> = {
  task: { object: 'Task', action: 'Task.NewTask' },
  event: { object: 'Event', action: 'Event.NewEvent' },
  call: { object: 'Task', action: 'Task.LogACall' },
  contact: { object: 'Contact', action: 'Contact.NewContact' },
  opportunity: { object: 'Opportunity', action: 'Opportunity.NewOpportunity' },
};
/** On the layout, but not a field of the event: each attendee is a record of its own. */
const ATTENDEES = 'Attendees';
type Spot = LayoutSection['columns'][number][number];

/** The layout's columns; without an active design, the fields the object can't do without. */
export function columnsOf(body: JsonObject | null, describe: DescribeView): readonly (readonly Spot[])[] {
  const columns = body ? sectionsOf(body)[0]!.columns.map((c) => c.filter((s) => s.field !== null)).filter((c) => c.length > 0) : [];
  return columns.length ? columns : [describe.fields.filter((f) => f.required && f.createable && f.type !== 'boolean').map((f) => ({ field: f.name, behavior: 'required' as const }))];
}
const WIDE_TYPES = new Set(['textarea', 'longtextarea', 'richtext', 'datetime', 'name', 'address', 'multipicklist']);
/** In one column short fields stand side by side. */
const isWide = (describe: DescribeView, name: string): boolean =>
  name === ATTENDEES || name === 'ActivityDate' || name === describe.nameField || WIDE_TYPES.has(fieldNamed(describe, name)?.type ?? '');

export interface ActivityFormProps { readonly kind: Kind; readonly about: ComposerAbout; readonly place: ComposerPlace; readonly onClose: () => void; readonly onDirty: (dirty: boolean) => void }

const sectionOf = (columns: readonly (readonly Spot[])[]): readonly LayoutSection[] => [{ label: '', headingOnDetail: false, headingOnEdit: false, tabOrder: 'topDown', columns }];

/** New Task, New Event, Log a Call, and the short New Contact and New Opportunity of the "+" menu. */
export function ActivityForm({ kind, about, place, onClose, onDirty }: ActivityFormProps) {
  const crm = useCrm();
  const session = useSession();
  const shape = SHAPES[kind];
  const describe = useDescribe(shape.object);
  const [first = null] = about.recordIds;
  const start = useLoad(describe ? `${kind}:${first ?? ''}` : null, async () => {
    // An action that was switched off in the Builder has no design; the window then still opens.
    const action = await crm.actionView(shape.action).catch((e: unknown) => { if (e instanceof CrmError && e.status === 404) return null; throw e; });
    const values: RecordValues = { ...(await crm.newDefaults(shape.object, { parent: first, action: shape.action })) };
    if (first && (shape.object === 'Task' || shape.object === 'Event')) {
      const object = objectOfId(session, first);
      values[object === 'Lead' || object === 'Contact' ? 'WhoId' : 'WhatId'] = first;
    }
    if (about.subject) values['Subject'] = about.subject;
    return { values, names: await namesFor(crm, session, describe!, values), columns: columnsOf(action?.body ?? null, describe!) };
  });
  if (!describe || !start.data) return <InPlace place={place} body={start.error ? <Failed of={start} /> : <Stencil rows={5} />} foot={null} />;
  return <Form {...{ shape, describe, about, place, onClose, onDirty }} {...start.data} />;
}

interface FormProps extends Omit<ActivityFormProps, 'kind'> { readonly shape: Shape; readonly describe: DescribeView; readonly columns: readonly (readonly Spot[])[]; readonly values: RecordValues; readonly names: Readonly<Record<string, string>> }
function Form({ shape, describe, about, place, onClose, onDirty, values, names, columns }: FormProps) {
  const crm = useFormCrm();
  const session = useSession();
  const tell = useTellChanges();
  const toast = useToast();
  const { links } = useNavigation();
  const { timeZone } = useArea();
  const draft = useDraft(values, names);
  const [busy, setBusy] = useState(false);
  /** The ticked rows that have theirs already, when Save is pressed again after one was refused. */
  const done = useRef(new Set<string>());
  const [attendees, setAttendees] = useState<readonly LookupItem[]>([{ id: session.user.id, label: session.user.name, icon: 'standard:user' }]);
  const dirty = Object.keys(draft.changes()).length > 0 || attendees.length !== 1 || attendees[0]!.id !== session.user.id;
  useUnsavedInTab(dirty);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  const isLead = objectOfId(session, String(draft.values['WhoId'] ?? '')) === 'Lead';
  const spots = columns.flat();
  const invites = spots.some((s) => s.field === ATTENDEES);
  const save = async (): Promise<void> => {
    const missing = draft.problems(requiredOf(sectionOf(columns), describe, true, draft.values));
    if (Object.keys(missing).length) return draft.fail({ fields: missing, page: [], duplicate: false });
    if (shape.object === 'Event' && String(draft.values['EndDateTime']) < String(draft.values['StartDateTime'])) return draft.fail({ fields: { EndDateTime: 'The end must be later than the start.' }, page: [], duplicate: false });
    setBusy(true);
    try {
      const given = newValues(values, { ...values, ...draft.values });
      const changed: RecordRef[] = [];
      let hidden = false;
      // Ticked rows of a list get one each.
      const targets = about.recordIds.length > 1 ? about.recordIds : [null];
      for (const id of targets) {
        if (id && done.current.has(id)) continue;
        const object = id && objectOfId(session, id);
        const made = await crm.create(shape.object, { values: { ...given, ...(id && { [object === 'Lead' || object === 'Contact' ? 'WhoId' : 'WhatId']: id }) } });
        changed.push({ object: shape.object, id: made.id });
        // The server gives no values of a private event that was made for somebody else.
        hidden = Object.keys(made.values).length === 0;
        if (id) done.current.add(id);
        for (const a of invites ? attendees.filter((x) => x.id !== given['OwnerId']) : []) {
          // The event is saved by now: saving again would make a second one.
          await crm.create('EventRelation', { values: { EventId: made.id, RelationId: a.id } }).catch((e: unknown) => { toast({ variant: 'warning', title: `${a.label} could not be added to the event.`, message: messageOf(e) }); });
        }
      }
      for (const field of ['WhoId', 'WhatId']) {
        const id = String(draft.values[field] ?? '');
        const object = id && objectOfId(session, id);
        if (object) changed.push({ object, id });
      }
      tell(changed);
      const subject = ['Subject', 'Name', 'FirstName', 'LastName'].map((f) => draft.values[f]).filter(Boolean).join(' ');
      const label = objectNamed(session, shape.object)?.labelPlural ?? '';
      toast({ variant: 'success', hasLink: true, title: targets.length > 1 ? `${targets.length} ${inSentence(label)} were created.` : <>{describe.label} {hidden ? subject : <a href={links.record(shape.object, changed[0]!.id)}>{subject}</a>} was created.</> });
      onClose();
    } catch (error) {
      draft.fail(errorsOf(error, new Set(spots.flatMap(({ field: name }) => { const field = fieldNamed(describe, name ?? ''); return field ? partsOfField(field) : []; })), describe));
      setBusy(false);
    }
    return undefined;
  };
  const one = ({ field: name, behavior }: Spot) => {
    if (name === ATTENDEES) return <AttendeesInput value={attendees} onChange={setAttendees} />;
    const field = fieldNamed(describe, name ?? '');
    if (!name || !field) return null;
    if (behavior === 'readonly' || !mayEdit(describe, field, true)) return <Input label={formLabel(describe, name)} value={draft.names[name] ?? draftText(field, draft.values[name], timeZone)} onChange={() => undefined} disabled />;
    if (isSubject(shape.object, name)) return <SubjectInput draft={draft} object={shape.object} field={field} required={behavior === 'required' || field.required === true} />;
    // A lead has no account or opportunity to relate to, so the field is grey.
    if (name === 'WhatId' && isLead) return <Input label={field.label} value="" onChange={() => undefined} disabled helpText="You can't relate an activity of a lead to another record." />;
    return <FieldInput describe={describe} field={field} draft={draft} required={behavior === 'required'} label={formLabel(describe, name)} />;
  };
  return (
    <InPlace place={place}
      body={(
        <div className="dl-composer-grid">
          {draft.errors.page.map((m) => <div key={m} className="dl-composer-wide"><InlineAlert variant="error">{m}</InlineAlert></div>)}
          {columns.length > 1
            ? columns.map((c, i) => <div key={i} className="dl-form">{c.map((s) => <div key={s.field}>{one(s)}</div>)}</div>)
            : spots.map((s) => <div key={s.field} className={isWide(describe, s.field ?? '') ? 'dl-composer-wide' : undefined}>{one(s)}</div>)}
        </div>
      )}
      foot={<><ErrorSummary errors={draft.errors} describe={describe} /><Button variant="brand" disabled={busy} onClick={() => void save()}>Save</Button></>} />
  );
}

function AttendeesInput({ value, onChange }: { readonly value: readonly LookupItem[]; readonly onChange: (value: readonly LookupItem[]) => void }) {
  const crm = useCrm();
  const [asked, setAsked] = useState('');
  const find = (q: string) => async (): Promise<readonly LookupItem[]> => (await crm.lookup('EventRelation', 'RelationId', { q })).results.map((r) => ({ id: r.id, label: r.title, description: r.subtitle ?? undefined, icon: iconOr(r.icon) }));
  const found = useLoad(asked || null, find(asked));
  const recent = useLoad('recent', find(''));
  return <Lookup multiple label="Attendees" objectPlural="people" value={value} onChange={onChange} onSearch={setAsked} results={found.data ?? []} recent={recent.data ?? []} loading={found.loading} />;
}
