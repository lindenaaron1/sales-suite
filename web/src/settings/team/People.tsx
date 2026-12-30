import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { ClosedToView, NewInvitation, PersonRow, PersonState, RoleView } from '../../../../packages/platform/src/team-api.js';
import { useAskToClose, useGo } from '../../lib/unsaved';
import type { PersonValues } from '../../team/api';
import { Copy } from '../../team/Copy';
import { startAnew, useTeam } from '../../team/store';
import { Badge, Button, Card, CheckboxGroup, Combobox, ConfirmModal, DataTable, formatDateTime, InlineAlert, Input, isEmail, Modal, RadioGroup, SearchInput, useArea, useToast, type Column, type MenuEntry, type Sort } from '../../ui';
import type { SettingsPageProps } from '../Settings';
import { BUILDER_APP, SessionTable, useAsk, useSaving, Waiting, type AppChoice } from './parts';
import { useProof } from './Prove';

export const nameOf = (p: Pick<PersonRow, 'firstName' | 'lastName' | 'loginName'>): string => `${p.firstName} ${p.lastName}`.trim() || p.loginName;
const STATES: Readonly<Record<PersonState, { readonly label: string; readonly tone: 'success' | 'warning' | 'default' }>> = {
  active: { label: 'Active', tone: 'success' }, invited: { label: 'Invited', tone: 'warning' }, off: { label: 'Switched off', tone: 'default' },
};
/** Somebody who has not joined and whose invitation was taken back or is over needs a new one. */
const stateOf = (p: PersonRow) => (p.state === 'invited' && p.invitedUntil === null ? { label: 'No invitation', tone: 'default' as const } : STATES[p.state]);
const SHOWN = [{ value: 'on', label: 'At work' }, { value: 'off', label: 'Switched off' }, { value: 'all', label: 'Everybody' }] as const;
type Shown = (typeof SHOWN)[number]['value'];

/** Everybody below a person, however many levels: they can't be that person's manager. */
export function below(people: readonly Pick<PersonRow, 'id' | 'managerId'>[], id: string): ReadonlySet<string> {
  const found = new Set([id]);
  for (let before = 0; before !== found.size;) {
    before = found.size;
    for (const p of people) if (p.managerId !== null && found.has(p.managerId)) found.add(p.id);
  }
  return found;
}

type Open =
  | { readonly what: 'edit'; readonly person: PersonRow | null }
  | { readonly what: 'invitation'; readonly invitation: NewInvitation; readonly reason: 'new' | 'password' | 'authenticator' }
  | { readonly what: 'invite' | 'take-back' | 'password' | 'authenticator' | 'on' | 'off' | 'give' | 'sessions'; readonly person: PersonRow };
/** Where everybody changes their own password and phone, and sees where they are signed in. */
const MY_SIGN_IN = '/settings/sign-in';
const isYou = (person: Pick<PersonRow, 'id'>, session: SettingsPageProps['session']): boolean => person.id === session.user.id;
/** The person was at work here before. */
const hasJoined = (person: PersonRow): boolean => person.hasAuthenticator || person.lastSeenAt !== null;

export function People(props: SettingsPageProps) {
  const { team, session } = props;
  const { timeZone } = useArea();
  const toast = useToast();
  const people = useAsk(team.people);
  const roles = useAsk(team.roles);
  const { busy, error, say, save } = useSaving();
  const { prove, question } = useProof();
  const go = useGo();
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState<Shown>('on');
  const [sort, setSort] = useState<Sort>({ column: 'name', direction: 'asc' });
  const [open, setOpen] = useState<Open | null>(null);
  const apps = useMemo<readonly AppChoice[]>(() => [
    ...session.apps.filter((a) => a.name !== BUILDER_APP).map((a) => ({ value: a.name, label: a.label })), { value: BUILDER_APP, label: 'App Builder' },
  ], [session.apps]);
  const all = people.data;
  const byId = useMemo(() => new Map(all?.map((p) => [p.id, p])), [all]);
  const roleName = useMemo(() => new Map(roles.data?.roles.map((r) => [r.id, r.label])), [roles.data]);
  const managerOf = (p: PersonRow): string => { const m = p.managerId === null ? undefined : byId.get(p.managerId); return m ? nameOf(m) : ''; };
  const appsOf = (p: PersonRow): string => (p.apps === null ? 'Every app' : apps.filter((a) => p.apps!.includes(a.value)).map((a) => a.label).join(', ') || 'None');
  const seen = (p: PersonRow): string => (p.lastSeenAt ? formatDateTime(p.lastSeenAt, timeZone) : '');
  const columns: readonly Column<PersonRow>[] = [
    { id: 'name', label: 'Name', sortable: true, width: 190, noMenu: true, text: nameOf, render: (p) => <Button variant="base" className="st-cell-button" onClick={() => setOpen({ what: 'edit', person: p })}>{nameOf(p)}</Button> },
    { id: 'loginName', label: 'Sign-in name', sortable: true, width: 180, noMenu: true, text: (p) => p.loginName, render: (p) => p.loginName },
    { id: 'role', label: 'Role', sortable: true, width: 110, noMenu: true, text: (p) => roleName.get(p.role) ?? p.role, render: (p) => roleName.get(p.role) ?? p.role },
    { id: 'manager', label: 'Manager', sortable: true, width: 140, noMenu: true, text: managerOf, render: managerOf },
    { id: 'state', label: 'State', sortable: true, width: 110, noMenu: true, text: (p) => stateOf(p).label, render: (p) => <Badge tone={stateOf(p).tone}>{stateOf(p).label}</Badge> },
    { id: 'apps', label: 'Apps', sortable: true, width: 140, noMenu: true, text: appsOf, render: appsOf },
    { id: 'seen', label: 'Last seen', sortable: true, width: 170, noMenu: true, text: seen, render: seen },
  ];
  const rows = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const found = (all ?? []).filter((p) => (shown === 'all' || (shown === 'off') === (p.state === 'off'))
      && words.every((w) => [nameOf(p), p.loginName, p.email, p.title, p.phone, roleName.get(p.role) ?? ''].some((t) => t.toLowerCase().includes(w))));
    const column = columns.find((c) => c.id === sort.column);
    const key = (p: PersonRow): string => (sort.column === 'seen' ? p.lastSeenAt ?? '' : column?.text?.(p) ?? '');
    const by = sort.direction === 'asc' ? 1 : -1;
    return found.sort((a, b) => by * key(a).localeCompare(key(b), 'en', { sensitivity: 'base', numeric: true }) || nameOf(a).localeCompare(nameOf(b)));
    // The columns say nothing that isn't in these.
  }, [all, search, shown, sort, roleName, apps, timeZone]);

  const put = (person: PersonRow): void => { if (all) people.set(all.some((p) => p.id === person.id) ? all.map((p) => (p.id === person.id ? person : p)) : [...all, person]); };
  const invited = (invitation: NewInvitation, reason: 'new' | 'password' | 'authenticator'): void => { put(invitation.person); setOpen({ what: 'invitation', invitation, reason }); };
  const run = async (work: () => Promise<PersonRow>, title: string): Promise<void> => {
    const answer = await save(work);
    if (!answer) return;
    put(answer.done);
    setOpen(null);
    toast({ variant: 'success', title });
    // Records, managers and names of others may have changed with it.
    people.reload();
  };
  const actions = (person: PersonRow): readonly MenuEntry[] => {
    const entry = (what: Exclude<Open['what'], 'edit' | 'invitation'>, label: string, icon: `utility:${string}`): MenuEntry => ({ id: what, label, icon, onSelect: () => { say(null); setOpen({ what, person }); } } as MenuEntry);
    const edit: MenuEntry = { id: 'edit', label: 'Edit', icon: 'utility:edit', onSelect: () => setOpen({ what: 'edit', person }) };
    // An admin who resets their own password from here is signed out in front of the invitation they would need.
    if (isYou(person, session)) {
      const mine = (id: string, label: string, icon: `utility:${string}`): MenuEntry => ({ id, label, icon, onSelect: () => go(MY_SIGN_IN) } as MenuEntry);
      return [edit, mine('password', 'Change My Password', 'utility:reset_password'), mine('authenticator', 'Set Up a New Phone', 'utility:phone_portrait'), mine('sessions', 'Where I Am Signed In', 'utility:desktop')];
    }
    return [
      edit,
      ...(person.state === 'off' ? [entry('on', 'Switch On Again', 'utility:undelete'), ...(person.records === 0 ? [] : [entry('give', 'Give Their Records to…', 'utility:people')])] : [
        ...(person.state === 'invited' ? [entry('invite', 'New Invitation', 'utility:email')] : [entry('password', 'Reset Password', 'utility:reset_password'), entry('authenticator', 'Reset Second Step', 'utility:phone_portrait')]),
        ...(person.invitedUntil !== null ? [entry('take-back', 'Take Back the Invitation', 'utility:undo')] : []),
        entry('sessions', 'Where They Are Signed In', 'utility:desktop'),
        entry('off', 'Deactivate', 'utility:ban'),
      ]),
    ];
  };
  const waiting = [people, roles].find((a) => a.data === null);
  if (waiting || !all || !roles.data) return <Waiting of={waiting ?? people} />;
  const close = (): void => { setOpen(null); say(null); };
  const ask = async (what: 'invite' | 'password' | 'authenticator', person: PersonRow): Promise<void> => {
    const answer = await save(() => prove((proof) => (what === 'invite' ? team.invite(person.id, proof) : team.reset(person.id, what, proof))));
    if (answer) invited(answer.done, what === 'invite' ? 'new' : what);
  };
  return (
    <div className="st-cards st-cards_wide">
      {people.error ? <InlineAlert variant="error">{people.error}</InlineAlert> : null}
      <Card title={`People (${rows.length})`} icon="standard:people" flush actions={<Button variant="brand" onClick={() => setOpen({ what: 'edit', person: null })}>Add a Person</Button>}>
        <div className="st-tools">
          <SearchInput label="Search the people" placeholder="Search..." value={search} onChange={setSearch} />
          <Combobox label="Show" hideLabel options={SHOWN} value={shown} onChange={(v) => setShown((v ?? 'on') as Shown)} />
        </div>
        <DataTable label="People" columns={columns} rows={rows} rowId={(p) => p.id} sort={sort} onSort={setSort} rowActions={actions} height={rows.length > 12 ? 'max(320px, calc(100vh - 260px))' : undefined} empty={search ? 'Nobody fits these words.' : 'Nobody here.'} />
      </Card>
      {open?.what === 'edit' ? <PersonWindow person={open.person} people={all} roles={roles.data.roles} apps={apps} you={open.person !== null && isYou(open.person, session)} onClose={close} onSave={async (values, changes) => {
        const { person } = open;
        if (person) { const answer = await save(() => prove((proof) => team.change(person.id, changes, proof))); if (answer && changes.role !== undefined && isYou(person, session)) { startAnew('/settings'); return; } if (answer) { put(answer.done); close(); toast({ variant: 'success', title: `${nameOf(answer.done)} was saved.` }); people.reload(); } }
        else { const answer = await save(() => prove((proof) => team.add(values, proof))); if (answer) invited(answer.done, 'new'); }
      }} busy={busy} error={error} /> : null}
      {open?.what === 'invitation' ? <InvitationWindow {...open} onClose={close} /> : null}
      {open && (open.what === 'invite' || open.what === 'password' || open.what === 'authenticator') ? (
        <ConfirmModal title={{ invite: 'New invitation', password: 'Reset the password', authenticator: 'Reset the second step' }[open.what]} confirmLabel={open.what === 'invite' ? 'Invite' : 'Reset'} busy={busy} onCancel={close} onConfirm={() => void ask(open.what as 'invite', open.person)}>
          {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
          {open.what === 'invite' ? `${open.person.invitedUntil === null ? '' : `The invitation ${nameOf(open.person)} has now stops working. `}You get a new one to send.`
            : open.what === 'password' ? `${nameOf(open.person)} is signed out everywhere at once, and the present password stops working. The keys of their AI programs end too. You get an invitation to send, with which they choose a new one.`
              : `${nameOf(open.person)} is signed out everywhere at once, and the keys of their AI programs end. You get an invitation to send, with which they set up the app on their phone again. The password stays.`}
        </ConfirmModal>
      ) : null}
      {open?.what === 'take-back' ? (
        <ConfirmModal title="Take back the invitation" confirmLabel="Take Back" busy={busy} onCancel={close} onConfirm={() => void run(() => team.takeBack(open.person.id), `The invitation of ${nameOf(open.person)} was taken back.`)}>
          {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
          From now on nobody gets in with the invitation of {nameOf(open.person)}. {open.person.state === 'invited' ? 'They stay in the list, and you can invite them again.' : 'Until you reset their sign-in again, they can\'t come in.'}
        </ConfirmModal>
      ) : null}
      {open?.what === 'on' ? (
        <ConfirmModal title="Switch on again" confirmLabel="Switch On" busy={busy} onCancel={close} onConfirm={() => void run(() => prove((proof) => team.on(open.person.id, proof)), hasJoined(open.person) ? `${nameOf(open.person)} can sign in again.` : `${nameOf(open.person)} is switched on. Now send a new invitation.`)}>
          {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
          {hasJoined(open.person) ? `${nameOf(open.person)} can sign in again with the password from before.` : `${nameOf(open.person)} had not joined yet. Send them a new invitation afterwards.`} Records that were given to others stay with them.
        </ConfirmModal>
      ) : null}
      {open?.what === 'off' ? <OffWindow person={open.person} people={all} busy={busy} error={error} closedTo={team.closedTo} onClose={close} onOff={(giveTo) => void run(() => team.off(open.person.id, giveTo), `${nameOf(open.person)} can't sign in any more.`)} /> : null}
      {open?.what === 'give' ? <GiveWindow person={open.person} people={all} busy={busy} error={error} closedTo={team.closedTo} onClose={close} onGive={(giveTo, name) => void run(() => team.off(open.person.id, giveTo), `${name} has the records of ${nameOf(open.person)} now.`)} /> : null}
      {open?.what === 'sessions' ? <SessionsWindow person={open.person} team={team} onClose={close} /> : null}
      {question}
    </div>
  );
}

const NEW: PersonValues = { firstName: '', lastName: '', loginName: '', email: '', title: '', phone: '', role: '', managerId: null, apps: null };
const valuesOf = ({ firstName, lastName, loginName, email, title, phone, role, managerId, apps }: PersonRow): PersonValues => ({ firstName, lastName, loginName, email, title, phone, role, managerId, apps });

interface PersonWindowProps {
  readonly person: PersonRow | null;
  readonly people: readonly PersonRow[];
  readonly roles: readonly RoleView[];
  readonly apps: readonly AppChoice[];
  readonly busy: boolean;
  readonly error: string | null;
  /** The person who looks at this window. */
  readonly you: boolean;
  /** `changes`: only what is different now, so that two admins at one person don't write over each other. */
  readonly onSave: (values: PersonValues, changes: Partial<PersonValues>) => Promise<void>;
  readonly onClose: () => void;
}
/** What is different between two states of the boxes. */
export const changedOf = (before: PersonValues, now: PersonValues): Partial<PersonValues> =>
  Object.fromEntries((Object.keys(now) as (keyof PersonValues)[]).filter((key) => JSON.stringify(now[key]) !== JSON.stringify(before[key])).map((key) => [key, now[key]]));

/** The question before a role is given or changed. Null where none is needed. */
export function roleQuestion(name: string, you: boolean, from: RoleView | undefined, to: RoleView | undefined): { readonly title: string; readonly text: string; readonly confirm: string; readonly strong: boolean } | null {
  if (!to || from?.id === to.id || (!from && !to.admin)) return null;
  if (to.admin) return { title: `Make ${name} an admin`, text: `An admin sees and changes every record of everybody. They add and switch off people, change roles, read the activity log and can turn the team off. They can also take the role Admin from you. Give it only to somebody you would trust with all of that.`, confirm: 'Make an Admin', strong: true };
  if (from!.admin && you) return { title: 'Give up being an admin', text: `This is you. From the next click on you are ${to.label}: People, Roles, Sharing, the activity log and the page of the main computer close for you, and you see only what ${to.label} may see. You can't take this back yourself. Another admin has to.`, confirm: 'Give It Up', strong: true };
  if (from!.admin) return { title: 'Change the role', text: `${name} is an admin now and becomes ${to.label}. From their next click on they see only what ${to.label} may see, and no longer manage the team.`, confirm: 'Change the Role', strong: false };
  return { title: 'Change the role', text: `${name} is ${from!.label} now and becomes ${to.label}. From their next click on they see and do what ${to.label} may.`, confirm: 'Change the Role', strong: false };
}

function PersonWindow({ person, people, roles, apps, busy, error, you, onSave, onClose }: PersonWindowProps) {
  // The role with the fewest rights: a new person never gets more by an oversight.
  const start = useMemo<PersonValues>(() => (person ? valuesOf(person) : { ...NEW, role: roles.filter((r) => !r.admin).at(-1)?.id ?? roles[0]?.id ?? '' }), [person, roles]);
  const [values, setValues] = useState(start);
  const [tried, setTried] = useState(false);
  const [asked, setAsked] = useState(false);
  const dirty = JSON.stringify(values) !== JSON.stringify(start);
  const { close } = useAskToClose(dirty, onClose);
  const set = (change: Partial<PersonValues>): void => setValues((v) => ({ ...v, ...change }));
  const role = roles.find((r) => r.id === values.role);
  const under = person ? below(people, person.id) : new Set<string>();
  const managers = people.filter((p) => !under.has(p.id) && (p.state !== 'off' || p.id === values.managerId)).map((p) => ({ value: p.id, label: nameOf(p), description: p.title || undefined })).sort((a, b) => a.label.localeCompare(b.label));
  const need = (text: string): string | null => (tried && text.trim() === '' ? 'Complete this field.' : null);
  const wrongMail = values.email.trim() !== '' && !isEmail(values.email);
  const send = (e: FormEvent): void => {
    e.preventDefault();
    setTried(true);
    if ([values.lastName, values.loginName, values.email, values.role].some((v) => v.trim() === '') || wrongMail || (values.apps?.length === 0)) return;
    if (roleQuestion('', you, roles.find((r) => r.id === person?.role), role)) setAsked(true); else save();
  };
  const save = (): void => {
    setAsked(false);
    const clean = { ...values, firstName: values.firstName.trim(), lastName: values.lastName.trim(), loginName: values.loginName.trim(), email: values.email.trim(), title: values.title.trim(), phone: values.phone.trim() };
    const changes = changedOf(start, clean);
    if (person && Object.keys(changes).length === 0) onClose(); else void onSave(clean, changes);
  };
  const ask = asked ? roleQuestion(nameOf(values), you, roles.find((r) => r.id === person?.role), role) : null;
  return (
    <Modal title={person ? `Edit ${nameOf(person)}` : 'Add a person'} requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button type="submit" form="person" variant="brand" disabled={busy}>{person ? 'Save' : 'Save and Invite'}</Button></>}>
      <form id="person" className="st-form" onSubmit={send} noValidate>
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        <div className="st-two">
          <Input label="First name" value={values.firstName} onChange={(firstName) => set({ firstName })} autoFocus />
          <Input label="Last name" required value={values.lastName} error={need(values.lastName)} onChange={(lastName) => set({ lastName })} />
          {/* The sign-in name follows the e-mail address until it is given one of its own. */}
          <Input label="E-mail" type="email" required value={values.email} error={need(values.email) ?? (tried && wrongMail ? 'You have entered an invalid format.' : null)} onChange={(email) => set({ email, ...(values.loginName === values.email && { loginName: email }) })} />
          <Input label="Sign-in name" required value={values.loginName} error={need(values.loginName)} hint="What they type to sign in." onChange={(loginName) => set({ loginName })} />
          <Input label="Title" value={values.title} onChange={(title) => set({ title })} />
          <Input label="Phone" type="phone" value={values.phone} onChange={(phone) => set({ phone })} />
          <Combobox label="Role" required options={roles.map((r) => ({ value: r.id, label: r.label, description: r.description }))} value={values.role} error={need(values.role)} onChange={(v) => set({ role: v ?? '' })} />
          <Combobox label="Manager" searchable noneOption="Nobody" options={managers} value={values.managerId} onChange={(managerId) => set({ managerId })} hint="A manager sees and changes the records of everybody below them." />
        </div>
        <RadioGroup label="Which apps can they open?" options={[{ value: 'all', label: 'Every app, also those that are made later' }, { value: 'some', label: 'Only these' }]} value={values.apps === null ? 'all' : 'some'} onChange={(v) => set({ apps: v === 'all' ? null : apps.map((a) => a.value) })} />
        {values.apps === null ? null : <CheckboxGroup label="Apps" options={apps} value={values.apps} error={tried && values.apps.length === 0 ? 'Tick at least one app.' : null} onChange={(next) => set({ apps: next })} />}
        {role && !role.admin && !role.program.builder && values.apps?.length === 1 && values.apps[0] === BUILDER_APP ? <InlineAlert variant="warning">With these ticks this person can't open anything: the App Builder also needs a role that may use it, and {role.label} may not. Tick one more app, or choose another role.</InlineAlert>
          : role && !role.admin && !role.program.builder && (values.apps === null || values.apps.includes(BUILDER_APP)) ? <p className="lb-weak">The App Builder also needs a role that may use it. {role.label} may not.</p> : null}
      </form>
      {ask ? <ConfirmModal title={ask.title} confirmLabel={ask.confirm} destructive={ask.strong} startOnCancel={ask.strong} onCancel={() => setAsked(false)} onConfirm={save}>{ask.text}</ConfirmModal> : null}
    </Modal>
  );
}

function InvitationWindow({ invitation, reason, onClose }: { readonly invitation: NewInvitation; readonly reason: 'new' | 'password' | 'authenticator'; readonly onClose: () => void }) {
  const { timeZone } = useArea();
  const office = useTeam().state?.mode === 'office';
  const name = nameOf(invitation.person);
  return (
    <Modal title={`An invitation for ${name}`} onClose={onClose} footer={<Button variant="brand" onClick={onClose}>Done</Button>}>
      <div className="st-form">
        <p>{office
          ? reason === 'new' ? `Send this text to ${name}. On their own computer they install Sales Suite and open it. Then they copy the whole text, choose File, "Join a team…", and press Join.` : `Send this text to ${name}. On their computer they copy the whole text, open Sales Suite, choose File, "New text from the admin…", and press "Use it".`
          : `Send this address to ${name}. They open it in their browser.`}</p>
        <Copy text={invitation.text} label="Copy the invitation" autoFocus />
        <p>It works once, until {formatDateTime(invitation.expiresAt, timeZone)}. Whoever has it can use it, so send it only to {name}.</p>
        <InlineAlert variant="info">You see it only now. If it gets lost, make a new one from the menu beside their name.</InlineAlert>
      </div>
    </Modal>
  );
}

/** Who can take the records of somebody. */
const receivers = (people: readonly PersonRow[], from: PersonRow) => people.filter((p) => p.id !== from.id && p.state === 'active').map((p) => ({ value: p.id, label: nameOf(p), description: p.title || undefined })).sort((a, b) => a.label.localeCompare(b.label));

/**
 * What the one who gets the records of somebody can't open of them, and which private notes and events they can then read:
 * undefined until the server has said it, and the button waits for that.
 */
function useClosed(closedTo: (id: string, to: string) => Promise<ClosedToView>, from: string, to: string | null): Pick<ClosedToView, 'said' | 'saidOfPrivate'> | null | undefined {
  const [closed, setClosed] = useState<Pick<ClosedToView, 'said' | 'saidOfPrivate'> | null | undefined>(null);
  useEffect(() => {
    if (to === null) { setClosed(null); return undefined; }
    let asked = true;
    setClosed(undefined);
    closedTo(from, to).then((view) => asked && setClosed(view), () => asked && setClosed(null));
    return () => { asked = false; };
  }, [closedTo, from, to]);
  return closed;
}

export function OffWindow({ person, people, busy, error, closedTo, onClose, onOff }: { readonly person: PersonRow; readonly people: readonly PersonRow[]; readonly busy: boolean; readonly error: string | null; readonly closedTo: (id: string, to: string) => Promise<ClosedToView>; readonly onClose: () => void; readonly onOff: (giveTo: string | null) => void }) {
  const [to, setTo] = useState<string | null>(null);
  const [keep, setKeep] = useState(false);
  const closed = useClosed(closedTo, person.id, keep ? null : to);
  const [tried, setTried] = useState(false);
  const name = nameOf(person);
  const { records } = person;
  const others = receivers(people, person);
  const team = people.filter((p) => p.managerId === person.id && p.state !== 'off').length;
  const go = (): void => { setTried(true); if (records === 0 || keep || to !== null) onOff(keep ? null : to); };
  return (
    <Modal title={`Deactivate ${name}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="destructive" disabled={busy || closed === undefined} onClick={go}>Deactivate</Button></>}>
      <div className="st-form">
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        <p>{name} is signed out everywhere at once and can't sign in any more. Their AI keys stop too. Nothing they made is deleted, and their name stays in the history.</p>
        {records === 0 ? <p>They own no records.</p> : (
          <>
            <RadioGroup label={records === undefined ? 'What happens to their records?' : `They own ${records.toLocaleString('en-US')} ${records === 1 ? 'record' : 'records'}. What happens to them?`} options={[{ value: 'give', label: 'Give them to somebody else' }, { value: 'keep', label: `Leave them with ${name}`, description: 'Managers above them and admins still see them, and can give them away later.' }]} value={keep ? 'keep' : 'give'} onChange={(v) => setKeep(v === 'keep')} />
            {keep ? null : <Combobox label="Give their records to" required searchable options={others} value={to} onChange={setTo} error={tried && to === null ? 'Choose a person.' : null} />}
            {closed?.said ? <InlineAlert variant="warning">{closed.said} Give them to somebody who can, or change the role first.</InlineAlert> : null}
            {closed?.saidOfPrivate ? <InlineAlert variant="warning">{closed.saidOfPrivate}</InlineAlert> : null}
          </>
        )}
        {team > 0 ? <InlineAlert variant="warning">{team === 1 ? 'One person has' : `${team} people have`} {name} as their manager. Give them another manager afterwards.</InlineAlert> : null}
      </div>
    </Modal>
  );
}

/** For somebody who is switched off already and still owns records. */
function GiveWindow({ person, people, busy, error, closedTo, onClose, onGive }: { readonly closedTo: (id: string, to: string) => Promise<ClosedToView>; readonly person: PersonRow; readonly people: readonly PersonRow[]; readonly busy: boolean; readonly error: string | null; readonly onClose: () => void; readonly onGive: (giveTo: string, name: string) => void }) {
  const [to, setTo] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const name = nameOf(person);
  const { records } = person;
  const others = receivers(people, person);
  const closed = useClosed(closedTo, person.id, to);
  const go = (): void => { setTried(true); const receiver = others.find((o) => o.value === to); if (receiver) onGive(receiver.value, receiver.label); };
  return (
    <Modal title={`Give away the records of ${name}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={busy || closed === undefined} onClick={go}>Give Them Away</Button></>}>
      <div className="st-form">
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        <p>{name} is switched off{records === undefined ? ' and may still own records' : ` and still owns ${records.toLocaleString('en-US')} ${records === 1 ? 'record' : 'records'}`}. They all go to one person. {name} stays switched off.</p>
        <Combobox label="Give their records to" required searchable options={others} value={to} onChange={setTo} error={tried && to === null ? 'Choose a person.' : null} />
        {closed?.said ? <InlineAlert variant="warning">{closed.said} Give them to somebody who can.</InlineAlert> : null}
        {closed?.saidOfPrivate ? <InlineAlert variant="warning">{closed.saidOfPrivate}</InlineAlert> : null}
      </div>
    </Modal>
  );
}

function SessionsWindow({ person, team, onClose }: Pick<SettingsPageProps, 'team'> & { readonly person: PersonRow; readonly onClose: () => void }) {
  const sessions = useAsk(() => team.sessions(person.id));
  return (
    <Modal title={`Where ${nameOf(person)} is signed in`} size="medium" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      {sessions.data ? <><SessionTable rows={sessions.data} />{sessions.data.length > 0 ? <p className="st-more">Each person ends their own under "My sign-in". To sign {nameOf(person)} out everywhere at once, reset their password, their second step, or deactivate them.</p> : null}</> : <Waiting of={sessions} />}
    </Modal>
  );
}
