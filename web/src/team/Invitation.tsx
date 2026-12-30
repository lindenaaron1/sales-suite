import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { InvitationView, SignInAnswer, TeamMode } from '../../../packages/platform/src/team-api.js';
import { Button, formatDateTime, Spinner } from '../ui';
import { door, DoorError } from './door';
import { DoorPage } from './Page';
import { Entry, NewPassword, passwordProblem } from './SecretInput';
import { TryAlert, useTry } from './try';
import { wentWrong } from './words';

export const INVITATION = '/invitation';
/** `/invitation#<token>`: what is after the # is never sent, so it stands in no log. */
export function tokenOf(address: Pick<Location, 'hash'>): string {
  const plain = address.hash.replace(/^#/, '');
  let after = plain;
  // Half an address, cut off in a message: the server says that it can't be used.
  try { after = decodeURIComponent(plain); } catch { /* as it is */ }
  return after.replace(/^token=/, '').trim();
}

const TITLES: Readonly<Record<InvitationView['what'], string>> = { join: 'Welcome to Sales Suite', password: 'Choose a new password', authenticator: 'Set up your second step again' };
const NEXT: Readonly<Record<InvitationView['what'], string>> = {
  join: 'Choose a password. After it you set up the app on your phone that gives you a second step.',
  password: 'Choose a new password. After it you type a code from your phone, as always.',
  authenticator: 'Your password stays as it is. Type it once, and then set up the app on your phone.',
};
const USED = "This invitation can't be used any more. It was used already, is too old, or was taken back. Ask your admin for a new one.";

export interface InvitationProps {
  readonly token: string;
  readonly mode: TeamMode;
  readonly onAnswer: (answer: SignInAnswer) => void;
  /** To the usual sign-in. */
  readonly onLeave: () => void;
}
export function Invitation({ token, mode, onAnswer, onLeave }: InvitationProps) {
  const [view, setView] = useState<InvitationView | null>(null);
  const [error, setError] = useState<{ readonly text: string; readonly final: boolean } | null>(null);
  const [turn, setTurn] = useState(0);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const attempt = useTry();
  const latest = useRef(mode);
  latest.current = mode;
  useEffect(() => {
    let gone = false;
    setError(null);
    if (!token) { setError({ text: 'Open the invitation again from the message your admin sent, with its whole address.', final: true }); return undefined; }
    door.invitation(token).then((v) => { if (!gone) setView(v); }, (e: unknown) => {
      if (gone) return;
      const final = e instanceof DoorError && [400, 404, 410].includes(e.status);
      setError({ text: final ? USED : wentWrong(e, latest.current, 'The invitation could not be opened. Try again.'), final });
    });
    return () => { gone = true; };
  }, [token, turn]);
  if (!view) {
    return (
      <DoorPage title="Your invitation">
        {error ? <div className="tm-form"><p role="alert">{error.text}</p><div className="tm-row">{error.final ? null : <Button variant="brand" onClick={() => setTurn(turn + 1)}>Try again</Button>}<Button onClick={onLeave}>To the Sign-In</Button></div></div>
          : <div className="st-wait"><Spinner label="Opening the invitation" /></div>}
      </DoorPage>
    );
  }
  const own = view.what === 'authenticator';
  const send = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const problem = own ? (password === '' ? 'Type your password.' : null) : passwordProblem(password, again);
    if (problem) { attempt.say(problem); return; }
    let used = false;
    const answer = await attempt.run(async () => {
      try { return await door.accept(token, password); } catch (error_) { used = error_ instanceof DoorError && [404, 410].includes(error_.status); throw error_; }
    }, own ? "That password isn't right." : 'This password was not taken. Choose another one.');
    if (used) { setView(null); setError({ text: USED, final: true }); return; }
    if (answer) onAnswer(answer);
  };
  return (
    <DoorPage title={TITLES[view.what]} team={view.team} lead={(
      <>
        <p>{view.what === 'join' ? `Hello ${view.name}. You were invited to work in "${view.team}".` : `Hello ${view.name}.`} {NEXT[view.what]}</p>
        <dl className="st-facts tm-facts"><dt>Your sign-in name</dt><dd>{view.loginName}</dd><dt>This invitation is good until</dt><dd>{formatDateTime(view.expiresAt, Intl.DateTimeFormat().resolvedOptions().timeZone)}</dd></dl>
      </>
    )}>
      <form className="tm-form" onSubmit={(e) => void send(e)} noValidate>
        <input type="text" name="username" autoComplete="username" value={view.loginName} readOnly hidden />
        {own ? <Entry label="Your password" required secret fill="current-password" name="password" value={password} onChange={setPassword} autoFocus />
          : <NewPassword label="Password" value={password} onChange={setPassword} again={again} onAgain={setAgain} names={[view.name, view.loginName, view.team]} autoFocus />}
        <TryAlert of={attempt} />
        <Button type="submit" variant="brand" stretch disabled={attempt.busy || attempt.until !== null}>Go On</Button>
      </form>
    </DoorPage>
  );
}
