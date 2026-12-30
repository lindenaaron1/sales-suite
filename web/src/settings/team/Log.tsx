import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LogLineView } from '../../../../packages/platform/src/team-api.js';
import { useServerBack } from '../../lib/design-changes';
import { messageOf } from '../../sales/api/client';
import { Badge, Button, Card, Combobox, formatDateTime, Illustration, InlineAlert, Spinner, useArea } from '../../ui';
import type { SettingsPageProps } from '../Settings';
import { useAsk } from './parts';

const PAGE = 50;
/** The kinds that are always offered; any other that comes along is added in plain words. */
const KINDS: Readonly<Record<string, string>> = {
  'sign-in': 'Signed in', 'sign-in-refused': 'Sign-in refused', 'signed-out': 'Signed out', 'password-changed': 'Password changed', 'session-ended': 'Signed out somewhere else',
  'person-added': 'Person added', 'invitation-taken-back': 'Invitation taken back', 'person-changed': 'Person changed', 'person-off': 'Person deactivated', 'person-on': 'Person switched on again', 'person-reset': 'Sign-in reset', 'role-changed': 'Role changed',
  'sharing-changed': 'Sharing changed', 'turns-changed': 'Giving out leads changed', 'records-given': 'Records given to somebody', import: 'Import', export: 'Export', 'ai-key-made': 'AI key made', 'ai-key-cancelled': 'AI key cancelled',
  'team-on': 'Team mode turned on', 'team-off': 'Team mode turned off', 'office-changed': 'Main computer or its connection changed', claimed: 'First admin set up', 'backup-changed': 'Backup settings changed', restored: 'Backup put back',
};
export const kindText = (what: string): string => KINDS[what] ?? (what.charAt(0).toUpperCase() + what.slice(1)).replaceAll('-', ' ');

/** Who did what and when. Nothing here can be changed or deleted. */
export function Log({ team }: SettingsPageProps) {
  const { timeZone } = useArea();
  const names = useAsk(team.names);
  const [who, setWho] = useState<string | null>(null);
  const [what, setWhat] = useState<string | null>(null);
  const [lines, setLines] = useState<readonly LogLineView[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const turn = useRef(0);
  const load = useCallback(async (before: string | null): Promise<void> => {
    const mine = ++turn.current;
    setBusy(true);
    try {
      const answer = await team.log({ before, who, what, limit: PAGE });
      if (mine !== turn.current) return;
      setLines((now) => (before === null ? answer.lines : [...(now ?? []), ...answer.lines]));
      setMore(answer.more);
      setSeen((now) => new Set([...now, ...answer.lines.map((l) => l.what)]));
      setError(null);
    } catch (e) {
      if (mine !== turn.current) return;
      setError(messageOf(e));
    }
    setBusy(false);
  }, [team, who, what]);
  useEffect(() => { void load(null); }, [load]);
  useServerBack(() => { if (error) void load(null); });
  const kinds = useMemo(() => [...new Set([...Object.keys(KINDS), ...seen])].map((k) => ({ value: k, label: kindText(k) })).sort((a, b) => a.label.localeCompare(b.label)), [seen]);
  const people = useMemo(() => (names.data ?? []).map((n) => ({ value: n.id, label: n.name })), [names.data]);
  return (
    <div className="st-cards st-cards_wide">
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      <Card title="Activity log" icon="standard:logging" flush actions={<Button disabled={busy} onClick={() => void load(null)}>Refresh</Button>}>
        <div className="st-tools">
          <Combobox label="Who" searchable noneOption="Everybody" options={people} value={who} placeholder="Everybody" onChange={setWho} />
          <Combobox label="What" searchable noneOption="Everything" options={kinds} value={what} placeholder="Everything" onChange={setWhat} />
        </div>
        {lines === null ? (error ? null : <div className="st-wait"><Spinner size="small" /></div>) : lines.length === 0 ? <Illustration picture="none" title="Nothing here.">{who || what ? 'Choose somebody else or something else above.' : null}</Illustration> : (
          <div className="st-scroll">
            <table className="st-table st-log">
              <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">From address</th></tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td>{formatDateTime(l.at, timeZone)}</td>
                    <td>{l.who?.name ?? 'Unknown'} {l.through === 'AI' ? <Badge>Through AI</Badge> : null}</td>
                    <td><strong>{kindText(l.what)}</strong><br />{l.text}</td>
                    <td>{l.address}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {more && lines?.length ? <div className="st-more"><Button disabled={busy} onClick={() => void load(lines.at(-1)!.id)}>Show Older Lines</Button></div> : null}
      </Card>
    </div>
  );
}
