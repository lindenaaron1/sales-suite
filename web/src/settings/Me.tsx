import { useState, type FormEvent } from 'react';
import { messageOf } from '../sales/api/client';
import { useUnsaved } from '../lib/unsaved';
import { PlainLink } from '../shell/Shell';
import { useTeamMode } from '../team/store';
import { Button, Card, InlineAlert, Input, useToast } from '../ui';
import type { SettingsPageProps } from './Settings';

const FIELDS = ['FirstName', 'LastName', 'Title', 'Email', 'Phone'] as const;
export type Details = Readonly<Record<(typeof FIELDS)[number], string>>;

export const detailsOf = (values: SettingsPageProps['session']['user']['values']): Details =>
  Object.fromEntries(FIELDS.map((field) => [field, String(values[field] ?? '')])) as Details;
/** What the person changed, without spaces around it; an emptied field is null. */
export const changesOf = (before: Details, now: Details): Readonly<Record<string, string | null>> =>
  Object.fromEntries(FIELDS.filter((f) => now[f].trim() !== before[f]).map((f) => [f, now[f].trim() || null]));

type MeProps = Pick<SettingsPageProps, 'api' | 'session' | 'onChanged'>;
/** Who works here: stands beside what they do, and under the e-mails they write. In a team an admin keeps the names of everybody. */
export const Me = (props: MeProps) => (useTeamMode() === 'solo' ? <MyDetails {...props} /> : <KeptByAdmin {...props} />);

const SHOWN = [['Title', 'Job title'], ['Email', 'E-mail address'], ['Phone', 'Phone']] as const;
function KeptByAdmin({ session: { user } }: MeProps) {
  const values = detailsOf(user.values);
  const admin = user.permissions?.includes('users.manage') ?? false;
  return (
    <Card title="Your name and e-mail address" icon="standard:user">
      <div className="st-form">
        <p>They stand beside what you do here, and in the e-mails you write.</p>
        <dl className="st-facts st-me"><div className="st-fact"><dt>Name</dt><dd>{user.name}</dd></div>{SHOWN.map(([field, label]) => <div key={field} className="st-fact"><dt>{label}</dt><dd>{values[field] || 'None'}</dd></div>)}</dl>
        <p className="lb-weak">{admin ? <>You change them, like those of everybody, under <PlainLink to="/settings/people">People</PlainLink>.</> : 'An admin changes them in Settings, under People.'}</p>
      </div>
    </Card>
  );
}

function MyDetails({ api, session, onChanged }: MeProps) {
  const toast = useToast();
  const { id, values } = session.user;
  const before = detailsOf(values);
  const [typed, setTyped] = useState<Partial<Details>>({});
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now: Details = { ...before, ...typed };
  const changes = changesOf(before, now);
  const dirty = Object.keys(changes).length > 0;
  useUnsaved(dirty);
  const field = (name: keyof Details) => ({ value: now[name], onChange: (value: string) => setTyped({ ...typed, [name]: value }) });
  const save = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setTried(true);
    if (!now.LastName.trim()) return;
    setBusy(true);
    try {
      await api.me(id, changes);
      await onChanged();
      // What was typed in the meantime stays.
      setTyped((t) => (t === typed ? {} : t));
      setError(null);
      toast({ variant: 'success', title: 'Your details were saved.' });
    } catch (e) {
      setError(messageOf(e));
    }
    setBusy(false);
  };
  return (
    <Card title="Your name and e-mail address" icon="standard:user">
      <form className="st-form" onSubmit={(e) => void save(e)} noValidate>
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        <p>They stand beside what you do here, and in the e-mails you write.</p>
        <Input label="First name" maxLength={40} {...field('FirstName')} />
        <Input label="Last name" required maxLength={80} error={tried && !now.LastName.trim() ? 'Complete this field.' : null} {...field('LastName')} />
        <Input label="Job title" maxLength={80} {...field('Title')} />
        <Input label="E-mail address" type="email" {...field('Email')} />
        <Input label="Phone" type="phone" {...field('Phone')} />
        <div><Button type="submit" variant="brand" disabled={busy || !dirty}>Save</Button></div>
      </form>
    </Card>
  );
}
