import type { RecordValues, RunContext } from '@sales-suite/platform';
import type { ConvertResult, ConvertSettings } from '@sales-suite/platform/api';
import { roundHalfUp } from '@sales-suite/platform/records';
import { BadInput, notFound, recordValues, Refusal, type Input } from '@sales-suite/app-builder';
import { CONVERSION_SETTING, CONVERTED_OBJECTS, conversionOf, onObject, type ConvertedObject, type LeadConversion } from '@sales-suite/platform/page-engine';
import { addDays, today } from '../core/clock.js';
import { moveMemberships } from '../campaigns/on-convert.js';
import type { SalesCall } from '../http/route.js';


type Target = { readonly id: string } | { readonly create: RecordValues };

function target(body: Input, name: string): Target {
  const from = body.within(name);
  if (from.has('id')) return { id: from.id('id') };
  return { create: recordValues(from.object('create'), name) };
}

const given = (values: RecordValues): RecordValues => Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null && v !== undefined && v !== ''));

const WIDTH = { private: 0, read: 1, edit: 2 } as const;

/** The design "Lead conversion". A field that was deleted since is left out, and so is an object that is closed to the person. */
export async function conversionSettings({ core, ctx, views, user }: Pick<SalesCall, 'core' | 'ctx' | 'views' | 'user'>): Promise<ConvertSettings> {
  const design = await core.platform.designs.getActive(ctx, { kind: 'setting', name: CONVERSION_SETTING });
  const set = conversionOf(design?.body as Readonly<Record<string, unknown>> | undefined);
  const there = async (path: string): Promise<boolean> => { const [object = '', field = ''] = path.split('.'); return (await views.schemas.has(object)) && (await views.schemas.field(object, field)) !== null; };
  const [mapped, shown, matches] = await Promise.all([
    Promise.all(set.mapping.map(async (m) => (await there(`Lead.${m.field}`)) && there(m.mapsTo))), Promise.all(set.shown.map(there)), Promise.all(set.matches.map(there)),
  ]);
  // What is on a lead goes by the lead. On a record that more people read, more people would read it.
  const { sharing } = user.rights;
  const takes = user.role === 'owner' ? undefined : CONVERTED_OBJECTS.filter((object) => WIDTH[sharing(object)] <= WIDTH[sharing('Lead')]);
  return { ...set, mapping: set.mapping.filter((_, i) => mapped[i]), shown: set.shown.filter((_, i) => shown[i]), matches: set.matches.filter((_, i) => matches[i]), ...(takes && { takes }) };
}

/** What a new record takes from the lead. What the window sends wins. */
function fromLead(object: ConvertedObject, lead: RecordValues, { mapping, closeInDays }: LeadConversion, day: string): RecordValues {
  const taken = Object.fromEntries(mapping.filter((m) => onObject([m.mapsTo], object).length > 0).map((m) => [onObject([m.mapsTo], object)[0]!, lead[m.field] ?? null]));
  if (object !== 'Opportunity') return taken;
  const close = closeInDays === null ? endOfQuarter(day) : addDays(day, closeInDays);
  return { CloseDate: close, ...given(taken) };
}

function endOfQuarter(day: string): string {
  const [year = 0, month = 1] = day.split('-').map(Number);
  return new Date(Date.UTC(year, Math.ceil(month / 3) * 3, 0)).toISOString().slice(0, 10);
}

/** "Convert": an account, a contact and, if wanted, an opportunity and a task from a lead, which can't be changed any more after it. */
export async function convertLead(call: SalesCall, leadId: string): Promise<ConvertResult> {
  const { core, ctx, body, user } = call;
  const { records } = core.platform;
  const statuses = ((await call.views.schemas.mustField('Lead', 'Status')).picklist ?? []).filter((p) => p.converted && p.active !== false);
  const status = statuses.find((p) => p.value === body.text('convertedStatus', { fallback: statuses[0]?.value ?? '' }));
  if (!status) throw new BadInput(statuses.length > 0 ? `Pick a converted status: ${statuses.map((p) => p.label).join(', ')}.` : 'No lead status is marked as the one a converted lead gets. The App Builder sets it in the field Lead Status.');
  const [account, contact] = [target(body, 'account'), target(body, 'contact')];
  const opportunity = body.raw('opportunity') ? target(body, 'opportunity') : null;
  if (opportunity && !(await call.views.schemas.has('Opportunity'))) throw notFound('This object');
  const task = body.raw('task') ? body.values('task') : null;
  const settings = await conversionSettings(call);
  const toAll = body.bool('showToAll', false);
  const takes = (object: ConvertedObject): boolean => toAll || !settings.takes || settings.takes.includes(object);
  const ownerId = body.idOrNull('ownerId') ?? user.id;
  if ((await core.users.byId(ctx.db, ownerId))?.values['IsActive'] !== true) throw notFound('The new owner');

  return records.transaction(ctx, async (tx) => {
    await records.lock(tx, 'Lead', [leadId]);
    const lead = (await records.get(tx, 'Lead', leadId))?.values;
    if (!lead) throw notFound('This lead');
    if (lead['IsConverted'] === true) throw new BadInput('This lead has already been converted.');

    /** The lead's field may hold more decimal places than the one its value goes to. */
    const fitting = async (object: string, taken: RecordValues): Promise<RecordValues> => Object.fromEntries(await Promise.all(Object.entries(taken).map(async ([name, value]) =>
      [name, typeof value === 'number' ? roundHalfUp(value, (await call.views.schemas.field(object, name))?.scale ?? 0) : value] as const)));

    /** `always` wins over what the window sends, and a chosen record gets it too. `fresh` is for a new one only. */
    const save = async (object: 'Account' | 'Contact' | 'Opportunity', wanted: Target, always: RecordValues = {}, fresh: RecordValues = {}): Promise<string> => {
      if ('id' in wanted) {
        const word = object.toLowerCase();
        const chosen = await records.get(tx, object, wanted.id, object === 'Account' ? ['Id'] : ['Id', 'AccountId']);
        if (!chosen) throw notFound(`This ${word}`);
        // The lead is put onto it, and what was on the lead with it.
        if (!(await core.gate.within(tx, object, [wanted.id], 'edit')).has(wanted.id)) throw new Refusal(403, "You can't change this record.");
        const accountOf = chosen.values['AccountId'];
        if (accountOf && accountOf !== always['AccountId']) throw new BadInput(`This ${word} belongs to another account.`);
        const { AccountId, ...others } = always;
        const changes = { ...(AccountId && !accountOf && { AccountId }), ...others };
        if (Object.keys(changes).length > 0) await records.update(tx, object, wanted.id, changes);
        return wanted.id;
      }
      const taken = await fitting(object, given(fromLead(object, lead, settings, today(tx))));
      return (await records.create(tx, object, { ...taken, OwnerId: ownerId, ...fresh, ...wanted.create, ...always })).id;
    };
    const accountId = await save('Account', account);
    const contactId = await save('Contact', contact, { AccountId: accountId, ...(lead['HasOptedOutOfEmail'] === true && { HasOptedOutOfEmail: true }) });
    const opportunityId = opportunity && await save('Opportunity', opportunity, { AccountId: accountId }, { StageName: settings.stage });
    const newOpportunityId = opportunity && 'create' in opportunity ? opportunityId : null;

    if (task) await records.create(tx, 'Task', { Status: 'Not Started', Priority: 'Normal', OwnerId: ownerId, ...task, WhoId: contactId, WhatId: opportunityId ?? accountId });
    const who = takes('Contact') ? contactId : null;
    const what = takes(opportunityId ? 'Opportunity' : 'Account') ? opportunityId ?? accountId : null;
    await moveActivities(call, tx, leadId, who, what);
    await shareNotesAndFiles(call, tx, leadId, [who, what].filter((id) => id !== null));
    await moveMemberships(call, tx, { leadId, contactId, newOpportunityId });
    await records.update(tx, 'Lead', leadId, {
      Status: status.value, OwnerId: ownerId, IsConverted: true, ConvertedDate: today(tx), ConvertedAccountId: accountId, ConvertedContactId: contactId,
      ConvertedOpportunityId: opportunityId,
    }, { allowSystemFields: true });
    return { accountId, contactId, opportunityId };
  }, { repeatable: true });
}

/**
 * The lead's calls, tasks and e-mails belong to the contact from now on. Nothing is counted or sent again for them.
 * Null for one of the two: more people read that record than read the lead, so they keep what they had there.
 */
async function moveActivities(call: SalesCall, tx: RunContext, leadId: string, contactId: string | null, whatId: string | null): Promise<void> {
  if (!contactId && !whatId) return;
  const { records } = call.core.platform;
  const quiet = call.core.platform.context(call.user, 'migration', tx.db);
  for (const [object, what] of [['Task', 'WhatId'], ['Event', 'WhatId'], ['EmailMessage', 'RelatedToId']] as const) {
    const { records: found } = await records.query(quiet, { object, fields: ['Id', what], filters: [{ field: 'WhoId', operator: 'equals', value: leadId }] });
    const rows = found.map((r) => ({ id: r.id, values: { ...(contactId && { WhoId: contactId }), ...(whatId && { [what]: r.values[what] ?? whatId }) } }));
    if (rows.length > 0) await records.saveMany(quiet, object, rows, { allOrNone: true });
  }
}

/** The lead is in no list and no search after this, so its notes and files are from now on also on the records made of it. */
async function shareNotesAndFiles(call: SalesCall, tx: RunContext, leadId: string, targets: readonly string[]): Promise<void> {
  if (targets.length === 0) return;
  const { records } = call.core.platform;
  const quiet = call.core.platform.context(call.user, 'migration', tx.db);
  const { records: only } = await records.query(quiet, { object: 'Note', fields: ['Id'], filters: [{ field: 'ParentId', operator: 'equals', value: leadId }] });
  const { rows: several } = await tx.db.query<{ note_id: string }>('SELECT note_id FROM crm_note_records WHERE record_id = $1', [leadId]);
  const notes = [...new Set([...only.map((n) => n.id), ...several.map((n) => n.note_id)])];
  await tx.db.query('INSERT INTO crm_note_records (note_id, record_id) SELECT n, r FROM unnest($1::text[]) n, unnest($2::text[]) r ON CONFLICT DO NOTHING', [notes, [leadId, ...targets]]);
  if (only.length > 0) await records.saveMany(quiet, 'Note', only.map((n) => ({ id: n.id, values: { ParentId: null } })), { allOrNone: true });

  const linksOf = async (ids: readonly string[]) => (await records.query(quiet, { object: 'ContentDocumentLink', fields: ['ContentDocumentId', 'LinkedEntityId'], filters: [{ field: 'LinkedEntityId', operator: 'in', value: [...ids] }] })).records;
  const there = new Set((await linksOf(targets)).map((l) => `${String(l.values['ContentDocumentId'])} ${String(l.values['LinkedEntityId'])}`));
  const wanted = (await linksOf([leadId])).flatMap((l) => targets.map((id) => ({ ContentDocumentId: l.values['ContentDocumentId']!, LinkedEntityId: id, ShareType: 'V' })))
    .filter((l) => !there.has(`${String(l.ContentDocumentId)} ${l.LinkedEntityId}`));
  if (wanted.length > 0) await records.saveMany(quiet, 'ContentDocumentLink', wanted.map((values) => ({ values })), { allOrNone: true });
}
