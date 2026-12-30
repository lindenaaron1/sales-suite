import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AuthenticatorView, RecoveryCodesView } from '../../../packages/platform/src/team-api.js';
import { Button, Spinner } from '../ui';
import { Copy } from './Copy';
import { door, DoorError } from './door';
import { Qr } from './Qr';
import { Entry } from './SecretInput';
import { TryAlert, useTry } from './try';

/** In fours, as an authenticator app shows it too. */
const spaced = (secret: string): string => secret.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');
export const figures = (code: string): string => code.replace(/[\s-]+/g, '');

export interface AuthenticatorProps {
  readonly onCodes: (codes: readonly string[], keysEnded: number) => void;
  /** The sign-in it belongs to is over. */
  readonly onLost: () => void;
  /** The new secret, where it was asked for already. */
  readonly made?: AuthenticatorView;
  /** Where the first code goes, when it isn't the sign-in that wants it. */
  readonly confirm?: (code: string) => Promise<RecoveryCodesView>;
}
/** Sets up the app that gives the second step. */
export function Authenticator({ onCodes, onLost, made: given, confirm = door.confirm }: AuthenticatorProps) {
  const [view, setView] = useState<AuthenticatorView | null>(given ?? null);
  const [code, setCode] = useState('');
  const { run, ...attempt } = useTry();
  const lost = useRef(onLost);
  lost.current = onLost;
  const orLost = async <T,>(work: Promise<T>): Promise<T> => {
    try { return await work; } catch (e) {
      if (e instanceof DoorError && e.status === 401 && (await door.state().catch(() => null))?.step === 'sign-in') lost.current();
      throw e;
    }
  };
  const begin = async (): Promise<void> => {
    const made = await run(() => orLost(door.authenticator()), 'The picture could not be made. Try again.');
    if (made) setView(made);
  };
  // Each question makes a new secret, so it is asked once.
  const asked = useRef(given !== undefined);
  useEffect(() => { if (!asked.current) { asked.current = true; void begin(); } });
  const send = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!/^\d{6}$/.test(figures(code))) { attempt.say('Type the six figures that the app shows.'); return; }
    const done = await run(() => orLost(confirm(figures(code))), "That code isn't right. Wait for the next one in the app, and type it before it changes.");
    if (done) onCodes(done.codes, done.keysEnded ?? 0);
    else setCode('');
  };
  if (!view) return <div className="tm-form"><TryAlert of={{ run, ...attempt }} />{attempt.busy || !attempt.error ? <div className="st-wait"><Spinner label="Making the picture" /></div> : <div><Button onClick={() => void begin()}>Try again</Button></div>}</div>;
  return (
    <form className="tm-form" onSubmit={(e) => void send(e)} noValidate>
      <ol className="st-steps">
        <li><p>Open an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or the password app of your phone. If you have none, get one from the app store. They are free.</p></li>
        <li>
          <p>In the app choose to add an account, and point the camera at this picture:</p>
          <Qr text={view.address} label="The picture for your authenticator app. The text to type is below it." />
          <p className="tm-here">Are you reading this on the phone itself? <a href={view.address}>Open it in the app here</a>, or copy the text below.</p>
          <details><summary>The camera doesn't work: type a text instead</summary><Copy text={spaced(view.secret)} label="Copy the text for the app" /></details>
        </li>
        <li><Entry label="The six figures that the app shows now" required numbers fill="one-time-code" name="code" maxLength={9} value={code} onChange={setCode} autoFocus /></li>
      </ol>
      <TryAlert of={{ run, ...attempt }} />
      <div><Button type="submit" variant="brand" disabled={attempt.busy || attempt.until !== null}>Go On</Button></div>
    </form>
  );
}
