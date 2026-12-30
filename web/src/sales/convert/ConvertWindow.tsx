import { useState } from 'react';
import type { ConvertResult, ConvertSettings, DescribeView, RecordView } from '../../../../packages/platform/src/api.js';
import type { FilterItem } from '../../../../packages/platform/src/contracts.js';
import { mappedFrom, onObject, textIn } from '../../../../packages/platform/src/page-engine/index.js';
import { useAskToClose, useDiffers } from '../../lib/unsaved';
import { Button, Checkbox, Combobox, InlineAlert, Input, Modal, toIsoDate, todayIn } from '../../ui';
import { messageOf } from '../api/client';
import { PeoplePicker } from '../../team/PeoplePicker';
import { fieldNamed, objectNamed, useAllowed, useButtonText, useCrm, useDescribe, useDescribeLoad, useLoad, useSession, useTellChanges } from '../api/context';
import { RecordLookup } from '../fields/FieldInput';
import { labelOf } from '../fields/kinds';
import { useLinks } from '../nav/context';
import type { ActionWindowProps } from '../record/actions';
import { Stencil } from '../ui/Stencil';
import { ConvertedScreen } from './ConvertedScreen';
import { keptWords, problemsOf, requestOf, SHOW_TO_ALL, startOf, type Choice, type ConvertForm } from './form';
import { PartChoice, type Match } from './PartChoice';
import { TaskPart } from './TaskPart';


export const ConvertAction = ({ ids, onClose }: ActionWindowProps) => (ids[0] ? <ConvertWindow leadId={ids[0]} onClose={onClose} /> : null);

export function ConvertWindow({ leadId, onClose }: { readonly leadId: string; readonly onClose: () => void }) {
  const crm = useCrm();
  const links = useLinks();
  const lead = useLoad(leadId, async () => {
    const [record, settings] = await Promise.all([crm.record('Lead', leadId), crm.convertSettings()]);
    const id = record.values['Opportunity__c'];
    const linked = typeof id === 'string' ? (await crm.query({ object: 'Opportunity', fields: ['Name', 'AccountId'], filters: [{ field: 'Id', operator: 'equals', value: id }], limit: 1 })).records[0] ?? null : null;
    return { record, linked, settings };
  });
  const [result, setResult] = useState<ConvertResult | null>(null);
  const { data: task, error: noTask } = useDescribeLoad('Task');
  if (result && lead.data) return <ConvertedScreen result={result} shown={lead.data.settings.shown} onClose={onClose} />;
  if (!lead.data || !task) return <Modal title="Convert Lead" size="medium" onClose={onClose}>{lead.error ?? noTask ? <InlineAlert variant="error">{lead.error ?? noTask}</InlineAlert> : <Stencil rows={8} columns={2} />}</Modal>;
  const { record, linked, settings } = lead.data;
  const { values } = record;
  if (values['IsConverted'] === true) {
    const contact = values['ConvertedContactId'];
    return (
      <Modal title="Convert Lead" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
        <p>This lead has already been converted.{typeof contact === 'string' && <> <a href={links.record('Contact', contact)}>Open the contact</a></>}</p>
      </Modal>
    );
  }
  return <Form lead={record} linked={linked} settings={settings} task={task} onClose={onClose} onDone={setResult} />;
}

const matchOf = (href: (object: string, id: string) => string, detail: readonly string[]) => (r: RecordView): Match =>
  ({ id: r.id, title: r.display['Name'] ?? '(no name)', detail: detail.flatMap((f) => r.display[f] ?? []).join(' • '), href: href(r.object, r.id) });

/** What a picklist starts with: its default, or its first value. */
const firstOf = (describe: DescribeView, name: string): string => {
  const values = (fieldNamed(describe, name)?.picklist ?? []).filter((p) => p.active !== false);
  return (values.find((p) => p.default) ?? values[0])?.value ?? '';
};

interface FormProps {
  readonly lead: RecordView;
  readonly linked: RecordView | null;
  readonly settings: ConvertSettings;
  readonly task: DescribeView;
  readonly onClose: () => void;
  readonly onDone: (result: ConvertResult) => void;
}
function Form({ lead, linked, settings, task, onClose, onDone }: FormProps) {
  const crm = useCrm();
  const session = useSession();
  const { user } = session;
  // A role that is closed to opportunities converts without one.
  const hasOpportunity = objectNamed(session, 'Opportunity') !== undefined;
  const { team, program } = useAllowed();
  const [account, opportunity] = [useDescribe('Account'), useDescribe(hasOpportunity ? 'Opportunity' : null)];
  const leadDescribe = useDescribe('Lead');
  const button = useButtonText();
  const nameOf = (object: string): string => objectNamed(session, object)?.label ?? object;
  const { record: href } = useLinks();
  const tell = useTellChanges();
  const statuses = (fieldNamed(leadDescribe, 'Status')?.picklist ?? []).filter((p) => p.converted && p.active !== false);
  const [picked, setPicked] = useState<string | null>(null);
  const status = picked ?? statuses[0]?.value ?? null;
  const { values, display } = lead;
  const named = (target: string): string => String(values[mappedFrom(settings, target) ?? ''] ?? '');
  const accountOfLinked = typeof linked?.values['AccountId'] === 'string' ? linked.values['AccountId'] : null;
  const [form, setForm] = useState<ConvertForm>(() => startOf((team && lead.values['OwnerId'] as string) || user.id, toIsoDate(todayIn(user.timeZone)), {
    account: named('Account.Name'), opportunity: named('Opportunity.Name'), status: firstOf(task, 'Status'), priority: firstOf(task, 'Priority'),
  }, linked && { id: linked.id, accountId: accountOfLinked }, !hasOpportunity));
  const [names, setNames] = useState<Readonly<Record<string, string>>>({ [user.id]: user.name, ...(accountOfLinked && { [accountOfLinked]: linked?.display['AccountId'] ?? '' }) });
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (change: Partial<ConvertForm>): void => setForm((f) => ({ ...f, ...change }));
  const accountId = form.account.mode === 'existing' ? form.account.id : null;
  const { close, saved } = useAskToClose(useDiffers(form, picked), onClose);

  const company = named('Account.Name');
  const [ofAccount, ofContact, ofOpportunity] = [onObject(settings.matches, 'Account'), onObject(settings.matches, 'Contact'), onObject(settings.matches, 'Opportunity')];
  const accounts = useLoad(company || null, async () => (await crm.query({
    object: 'Account', fields: ['Name', ...ofAccount], filters: [{ field: 'Name', operator: 'equals', value: company, literal: true }], limit: 5,
  })).records.map(matchOf(href, ofAccount)));
  const contacts = useLoad(`${lead.id}/${accountId ?? ''}`, async () => {
    const { matches } = await crm.duplicates('Contact', {
      FirstName: values['FirstName'] ?? null, LastName: values['LastName'] ?? null, Email: values['Email'] ?? null, Phone: values['Phone'] ?? null, ...(accountId && { AccountId: accountId }),
    });
    if (!matches.length) return [];
    const { records } = await crm.query({ object: 'Contact', fields: ['Name', ...ofContact], filters: [{ field: 'Id', operator: 'in', value: matches.map((m) => m.id) }], limit: matches.length });
    return matches.flatMap((m) => records.find((r) => r.id === m.id) ?? []).map(matchOf(href, ofContact));
  });
  const near: FilterItem[] = [...(linked ? [{ field: 'Id', operator: 'equals', value: linked.id } as const] : []), ...(accountId ? [{ field: 'AccountId', operator: 'equals', value: accountId } as const] : [])];
  const opportunities = useLoad(near.length && hasOpportunity ? JSON.stringify(near) : null, async () => (await crm.query({
    object: 'Opportunity', fields: ['Name', ...ofOpportunity], filters: near, logic: near.length > 1 ? '1 OR 2' : null, sort: [{ field: 'CloseDate', direction: 'desc' }], limit: 10,
  })).records.map(matchOf(href, ofOpportunity)));

  const problems = checked ? problemsOf(form) : {};
  const kept = keptWords(settings.takes, form.noOpportunity, nameOf);
  const search = (label: string, object: string, field: string, choice: Choice, matches: readonly Match[], onChange: (choice: Choice) => void) => {
    const other = choice.mode === 'existing' && choice.id && !matches.some((m) => m.id === choice.id) ? choice.id : null;
    return (
      <RecordLookup object={object} field={{ name: field, referenceTo: [label] }} label={`Search ${nameOf(label)}`} hideLabel value={other} name={other ? names[other] ?? '' : ''}
        onChange={(id, name) => { if (id) setNames((n) => ({ ...n, [id]: name })); onChange({ ...choice, mode: 'existing', id }); }} />
    );
  };

  const convert = async (): Promise<void> => {
    setChecked(true);
    if (Object.keys(problemsOf(form)).length) return;
    setBusy(true);
    setError(null);
    try {
      const result = await crm.convert(lead.id, requestOf(form, status ?? '', user.timeZone));
      tell([{ object: 'Lead', id: lead.id }, { object: 'Account', id: result.accountId }, { object: 'Contact', id: result.contactId }, ...(result.opportunityId ? [{ object: 'Opportunity', id: result.opportunityId }] : []), { object: 'Task', id: '*' }]);
      saved();
      onDone(result);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };

  return (
    <Modal title={`Convert ${nameOf('Lead')}`} tagline={display['Name']} size="medium" requiredNote onClose={close} className="dl-convert"
      footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={() => void convert()}>{button('Convert')}</Button></>}>
      {error && <InlineAlert variant="error">{error}</InlineAlert>}
      <p className="dl-convert-words">{textIn(session.labels, 'Convert_Intro')}</p>

      <PartChoice label={nameOf('Account')} icon="standard:account" choice={form.account} onChange={(account) => set({ account })} matches={accounts.data ?? []} error={problems.account}
        create={<Input label={labelOf(account, 'Name')} required value={form.account.name} maxLength={255} error={form.account.mode === 'new' ? problems.account : null} onChange={(name) => set({ account: { ...form.account, mode: 'new', name } })} />}
        search={search('Account', 'Contact', 'AccountId', form.account, accounts.data ?? [], (account) => set({ account }))} />
      <PartChoice label={nameOf('Contact')} icon="standard:contact" choice={form.contact} onChange={(contact) => set({ contact })} matches={contacts.data ?? []} error={problems.contact}
        create={<p className="dl-convert-name">{display['Name']}</p>}
        search={search('Contact', 'OpportunityContactRole', 'ContactId', form.contact, contacts.data ?? [], (contact) => set({ contact }))} />
      {hasOpportunity && <PartChoice label={nameOf('Opportunity')} icon="standard:opportunity" choice={form.opportunity} onChange={(opportunity) => set({ opportunity })} matches={opportunities.data ?? []} error={problems.opportunity} disabled={form.noOpportunity}
        create={<Input label={labelOf(opportunity, 'Name')} required={!form.noOpportunity} disabled={form.noOpportunity} value={form.opportunity.name} maxLength={120} error={form.opportunity.mode === 'new' ? problems.opportunity : null} onChange={(name) => set({ opportunity: { ...form.opportunity, mode: 'new', name } })} />}>
        <Checkbox label="Do not create a new opportunity upon conversion." checked={form.noOpportunity} onChange={(noOpportunity) => set({ noOpportunity })} />
      </PartChoice>}

      {kept && (
        <section className="dl-convert-part" aria-label="Notes, files, tasks and e-mails">
          <Checkbox label={SHOW_TO_ALL} checked={form.showToAll} onChange={(showToAll) => set({ showToAll })} />
          {!form.showToAll && <p className="dl-convert-words">{kept}</p>}
        </section>
      )}

      <section className="dl-convert-part" aria-label="Status">
        <div className="dl-pair">
          {team && program.transfer && <PeoplePicker label="Record Owner" required value={form.ownerId} error={problems.owner} onChange={(ownerId) => set({ ownerId })} />}
          <Combobox label="Converted Status" required options={statuses.map(({ value, label }) => ({ value, label }))} value={status} onChange={setPicked} />
        </div>
      </section>

      <TaskPart describe={task} task={form.task} onChange={(next) => set({ task: next })} reminderError={problems.reminder} />
    </Modal>
  );
}
