import { useEffect, useMemo, useRef, useState } from 'react';
import type { AfterRestoreView, PersonRow, RoleView } from '../../../packages/platform/src/team-api.js';
import { httpTransport } from '../sales/api/http';
import { NotDone } from '../settings/team/parts';
import { useProof } from '../settings/team/Prove';
import { Button, Checkbox, formatDateTime, Spinner, useArea } from '../ui';
import { createTeamApi } from './api';
import { DoorPage } from './Page';
import { askState, loadMe, signOut } from './store';
import { TryAlert, useTry } from './try';

const nameOf = (p: PersonRow): string => `${p.firstName} ${p.lastName}`.trim() || p.loginName;

/** For an admin after a backup was restored: whoever was switched off since the backup is on again, so somebody looks at the people before the others get in. `me`: the id of this admin, once it is known. */
export function AfterRestore({ team: teamName, me }: { readonly team: string | null; readonly me: string | null }) {
  const team = useMemo(() => createTeamApi(httpTransport()), []);
  const { timeZone } = useArea();
  const [view, setView] = useState<(AfterRestoreView & { readonly roles: readonly RoleView[] }) | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const attempt = useTry();
  const leaving = useTry();
  const { prove, question } = useProof();
  const ask = async (): Promise<void> => {
    const [found, { roles }] = await attempt.run(() => Promise.all([team.afterRestore(), team.roles()]), 'The people could not be loaded. Try again.') ?? [undefined, { roles: [] }];
    if (found) setView({ ...found, roles });
    // Another admin has looked at them already.
    else if (found === null) await askState();
  };
  const asked = useRef(false);
  useEffect(() => { if (!asked.current) { asked.current = true; void loadMe(); void ask(); } });
  const others = view && me !== null ? view.people.filter((p) => p.id !== me).sort((a, b) => nameOf(a).localeCompare(nameOf(b))) : null;
  const send = async (): Promise<void> => {
    let stopped = false;
    // The server asks for the password and a code when the last code of this sign-in is some minutes old.
    await attempt.run(() => prove((proof) => team.lookedAtPeople([...off], proof)).catch((e: unknown) => { if (!(e instanceof NotDone)) throw e; stopped = true; return null; }), 'That could not be saved. Try again.');
    if (stopped) return;
    // Also after a refusal: another admin may have been faster, and then the program opens.
    await askState();
  };
  const tick = (id: string, on: boolean): void => setOff((now) => { const next = new Set(now); if (on) next.add(id); else next.delete(id); return next; });
  const roleOf = (p: PersonRow): string => view?.roles.find((r) => r.id === p.role)?.label ?? p.role;
  return (
    <DoorPage title="A backup was restored" team={teamName} lead={view ? <p>Everything is as it was on {formatDateTime(view.backupMadeAt, timeZone)}: also the passwords, the phones, the roles, and who is switched off. Whoever you switched off after that could sign in again.</p> : null}>
      <div className="tm-form">
        {others === null ? (attempt.error ? <div><Button onClick={() => void ask()}>Try Again</Button></div> : <div className="st-wait"><Spinner /></div>) : (
          <>
            {others.length === 0 ? <p>Nobody but you can sign in.</p> : (
              <>
                <p>{others.length === 1 ? 'Besides you, this person can sign in again.' : `Besides you, these ${others.length} people can sign in again.`} Tick whoever must not. Until you press the button, nobody but admins gets in.</p>
                <ul className="tm-ticks" aria-label="Switch off">
                  {others.map((p) => (
                    <li key={p.id}>
                      <Checkbox label={`Switch off ${nameOf(p)} (${p.loginName}), ${roleOf(p)}`} checked={off.has(p.id)} onChange={(on) => tick(p.id, on)} />
                      {p.state === 'invited' ? <p>Has not joined yet, and needs a new invitation.</p> : null}
                    </li>
                  ))}
                </ul>
                <p>Their records stay. You can give them to somebody else later, in Settings, "People".</p>
              </>
            )}
            <div><Button variant="brand" disabled={attempt.busy} onClick={() => void send()}>{others.length === 0 ? 'Open Sales Suite' : off.size === 0 ? 'Let Everybody In' : `Switch Off ${off.size} and Let the Others In`}</Button></div>
          </>
        )}
        <TryAlert of={attempt} />
        <TryAlert of={leaving} />
        {question}
        <div><Button variant="base" disabled={leaving.busy} onClick={() => void leaving.run(signOut, 'You are still signed in: Sales Suite did not answer. Try again.')}>Sign Out</Button></div>
      </div>
    </DoorPage>
  );
}
