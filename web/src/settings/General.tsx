import { useEffect, useState } from 'react';
import { API_BASE } from '../../../packages/platform/src/api.js';
import { CURRENCIES, CURRENCY, signOf, useCurrency } from '../lib/money';
import { computerZone, zones } from '../lib/time-zone';
import { messageOf } from '../sales/api/client';
import { Button, Card, Combobox, ConfirmModal, formatDateTime, InlineAlert, useToast } from '../ui';
import { Me } from './Me';
import type { SettingsPageProps } from './Settings';

const names = new Intl.DisplayNames('en', { type: 'currency' });
const CHOICES = CURRENCIES.map((code) => ({ value: code, label: `${names.of(code) ?? code} (${signOf(code)})` }));

export function General(props: SettingsPageProps) {
  return <div className="st-cards"><Me {...props} />{props.allowed.admin ? <><Region {...props} /><Sample {...props} /></> : null}<About /></div>;
}

function Region({ api, session, onChanged }: SettingsPageProps) {
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const zone = session.user.timeZone;
  const currency = useCurrency(session);
  const here = computerZone();
  const save = async (send: () => Promise<unknown>): Promise<void> => {
    try {
      await send();
      await onChanged();
      setError(null);
      toast({ variant: 'success', title: 'Your settings were saved.' });
    } catch (e) {
      setError(messageOf(e));
    }
  };
  return (
    <Card title="Time zone and currency" icon="standard:settings">
      <div className="st-form">
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        <Combobox label="Time zone" searchable options={zones(zone).map((z) => ({ value: z, label: z.replaceAll('_', ' ') }))} value={zone} onChange={(v) => { if (v !== null && v !== zone) void save(() => api.timeZone(v)); }} />
        <p className="lb-weak">It is {formatDateTime(new Date().toISOString(), zone)} there now.{here && here !== zone ? <> <Button variant="base" onClick={() => void save(() => api.timeZone(here))}>Use the time zone of this computer ({here.replaceAll('_', ' ')})</Button></> : null}</p>
        <Combobox label="Currency" options={CHOICES} value={currency} onChange={(v) => { if (v !== null && v !== currency) void save(() => api.keep(CURRENCY, v)); }} />
        <p className="lb-weak">This is the sign in front of every sum. Sums that are saved already keep their number: nothing is converted.</p>
      </div>
    </Card>
  );
}

/** Gone for good once the lead is deleted. */
function Sample({ api }: SettingsPageProps) {
  const toast = useToast();
  const [there, setThere] = useState(false);
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.sample().then((s) => setThere(s.there), (e: unknown) => setError(messageOf(e))); }, [api]);
  if (!there) return error ? <InlineAlert variant="error">{error}</InlineAlert> : null;
  const remove = async (): Promise<void> => {
    setBusy(true);
    try {
      setThere((await api.deleteSample()).there);
      setError(null);
      toast({ variant: 'success', title: 'The test lead was deleted.' });
    } catch (e) {
      setError(messageOf(e));
    }
    setBusy(false);
    setAsked(false);
  };
  return (
    <Card title="Test lead" icon="standard:lead">
      <div className="st-form">
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        <p>Sales Suite came with one made-up lead, "TEST LEAD (delete me)", so that you have something to look at. Delete it when you start with your own.</p>
        <div><Button variant="destructive" onClick={() => setAsked(true)}>Delete the Test Lead</Button></div>
      </div>
      {asked ? (
        <ConfirmModal title="Delete the test lead" confirmLabel="Delete" busy={busy} onCancel={() => setAsked(false)} onConfirm={() => void remove()}>
          The lead "TEST LEAD (delete me)" is deleted for good. Everything you typed into this lead goes too. Everything else you made stays.
        </ConfirmModal>
      ) : null}
    </Card>
  );
}

function About() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    const gone = new AbortController();
    fetch(API_BASE.replace(/crm$/, 'health'), { signal: gone.signal })
      .then(async (res) => { if (res.ok) setVersion(((await res.json()) as { readonly version?: string }).version ?? null); })
      .catch(() => undefined);
    return () => gone.abort();
  }, []);
  return (
    <Card title="About Sales Suite" icon="standard:app">
      <div className="st-form">
        <p>{version === null ? 'Sales Suite' : `Sales Suite ${version}`}. Free and open source, under the MIT licence.</p>
        <p>Your records are kept only on the computer where Sales Suite runs. If you let an AI read them, what it reads goes to the company that runs it.</p>
        <p><a href="/assets/licences.txt" target="_blank" rel="noreferrer">Licences of the parts it uses</a></p>
      </div>
    </Card>
  );
}
