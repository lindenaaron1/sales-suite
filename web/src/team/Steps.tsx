import { useEffect, useState, type FormEvent } from 'react';
import type { SignInAnswer, TeamMode, TeamState } from '../../../packages/platform/src/team-api.js';
import { Button } from '../ui';
import { Authenticator, figures } from './Authenticator';
import { door, DoorError } from './door';
import { DoorPage } from './Page';
import { RecoveryCodes } from './RecoveryCodes';
import { Entry, NewPassword, passwordProblem } from './SecretInput';
import { holdPage } from './store';
import { TryAlert, useTry } from './try';

type Step = TeamState['step'];

export interface StepsProps {
  readonly start: Step;
  readonly mode: TeamMode;
  readonly team: string | null;
  /** Shown over a page: who was signed in there. */
  readonly over?: { readonly name: string | null; readonly loginName?: string | null };
  /** The last step was taken. */
  readonly onIn: () => void;
}

/** The way in, one page after the other, as the server's answers say. */
export function Steps({ start, mode, team: known, over, onIn }: StepsProps) {
  const [step, setStep] = useState<Step>(start);
  const [codes, setCodes] = useState<readonly string[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /** The name that was given to a new team just now. */
  const [named, setNamed] = useState<string | null>(null);
  useEffect(() => { setStep(start); setCodes(null); }, [start]);
  const team = known ?? named;
  const shown = codes !== null;
  useEffect(() => { if (!shown) return undefined; holdPage(true); return () => holdPage(false); }, [shown]);
  const follow = (answer: SignInAnswer): void => { setNote(null); if (answer.step === 'in') onIn(); else setStep(answer.step); };
  const restart = (say: string | null): void => { setNote(say); setStep('sign-in'); };
  if (codes) return <DoorPage title="Your recovery codes" team={team}><RecoveryCodes codes={codes} doneLabel="Open Sales Suite" onDone={() => { holdPage(false); onIn(); }} /></DoorPage>;
  switch (step) {
    case 'claim': return <Claim onAnswer={(answer, name) => { setNamed(name); follow(answer); }} />;
    case 'second-step': return <SecondStep team={team} onAnswer={follow} onBack={restart} />;
    case 'set-up': return (
      <DoorPage title="Set up your second step" team={team} lead={<p>Besides your password, Sales Suite asks for a code from your phone. So nobody gets in who only knows your password.</p>}>
        <Authenticator onCodes={setCodes} onLost={() => restart('That took too long. Sign in again.')} />
      </DoorPage>
    );
    default: return <SignIn mode={mode} team={team} over={over} note={note} onAnswer={follow} />;
  }
}

function SignIn({ mode, team, over, note, onAnswer }: { readonly mode: TeamMode; readonly team: string | null; readonly over: StepsProps['over']; readonly note: string | null; readonly onAnswer: (answer: SignInAnswer) => void }) {
  const [loginName, setLoginName] = useState(over?.loginName ?? '');
  const [password, setPassword] = useState('');
  const attempt = useTry();
  const wrong = "That sign-in name and password don't go together.";
  const send = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (loginName.trim() === '' || password === '') { attempt.say('Type your sign-in name and your password.'); return; }
    const answer = await attempt.run(() => door.signIn(loginName.trim(), password), wrong);
    if (!answer) { setPassword(''); return; }
    if (answer.step === 'sign-in') { setPassword(''); attempt.say(wrong); return; }
    onAnswer(answer);
  };
  return (
    <DoorPage title={over ? 'Sign in again' : 'Sign in'} team={team} lead={over ? (
      <p>You were signed out because nothing was done for a while, or because an admin or another of your computers ended it. What you were writing is still here{over.name ? `: sign in as ${over.name} and go on` : ''}. If somebody else signs in, it is lost.</p>
    ) : null}>
      <form className="tm-form" onSubmit={(e) => void send(e)} noValidate>
        {note ? <p role="status">{note}</p> : null}
        <Entry label="Sign-in name" required fill="username" name="username" value={loginName} onChange={setLoginName} autoFocus={!over?.loginName} />
        <Entry label="Password" required secret fill="current-password" name="password" value={password} onChange={setPassword} autoFocus={!!over?.loginName} />
        <TryAlert of={attempt} />
        <Button type="submit" variant="brand" stretch disabled={attempt.busy || attempt.until !== null}>Sign In</Button>
        <details className="tm-help"><summary>I can't sign in</summary><p>Ask an admin of your team for a new invitation. If you are the only admin: {mode === 'office' ? 'on the main computer open Sales Suite and choose Help, "An admin can\'t sign in…".' : <>on the server, <code>sudo sales-suite reset-admin</code> makes an invitation for you. The one-page guide shows how.</>}</p></details>
      </form>
    </DoorPage>
  );
}

function SecondStep({ team, onAnswer, onBack }: { readonly team: string | null; readonly onAnswer: (answer: SignInAnswer) => void; readonly onBack: (note: string | null) => void }) {
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const attempt = useTry();
  const wrong = recovery ? "That recovery code isn't right, or it was used before." : "That code isn't right. Wait for the next one in the app, and type it before it changes.";
  const send = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const typed = recovery ? code.trim() : figures(code);
    if (recovery ? typed === '' : !/^\d{6}$/.test(typed)) { attempt.say(recovery ? 'Type one of your recovery codes.' : 'Type the six figures that the app shows.'); return; }
    let over = false;
    const answer = await attempt.run(async () => {
      try { return await door.secondStep(typed); } catch (error) {
        over = error instanceof DoorError && error.status === 401 && (await door.state().catch(() => null))?.step === 'sign-in';
        // What the server says about a wrong code is about the clock of the phone, which a recovery code doesn't have.
        throw recovery && error instanceof DoorError && error.status === 400 ? new DoorError(400, wrong) : error;
      }
    }, wrong);
    if (over) { onBack('That took too long. Sign in again.'); return; }
    if (!answer) { setCode(''); return; }
    if (answer.step === 'second-step') { setCode(''); attempt.say(wrong); return; }
    onAnswer(answer);
  };
  const change = (): void => { setRecovery(!recovery); setCode(''); attempt.say(null); };
  const back = async (): Promise<void> => { await door.signOut().catch(() => undefined); onBack(null); };
  return (
    <DoorPage title={recovery ? 'Use a recovery code' : 'Type the code from your phone'} team={team}>
      <form className="tm-form" onSubmit={(e) => void send(e)} noValidate>
        {recovery
          ? <Entry key="recovery" label="Recovery code" required name="recovery-code" value={code} onChange={setCode} autoFocus hint="One of the codes you saved when you set up your sign-in. It works once. Is your phone lost? Then set up the new one right after: Settings, My sign-in, New phone." />
          : <Entry key="code" label="The six figures that the app shows now" required numbers fill="one-time-code" name="code" maxLength={9} value={code} onChange={setCode} autoFocus />}
        <TryAlert of={attempt} />
        <Button type="submit" variant="brand" stretch disabled={attempt.busy || attempt.until !== null}>Go On</Button>
        <div className="tm-row tm-row_apart">
          <Button variant="base" onClick={change}>{recovery ? 'Use the code from my phone' : 'Use a recovery code'}</Button>
          <Button variant="base" onClick={() => void back()}>Start again</Button>
        </div>
      </form>
    </DoorPage>
  );
}

const EMPTY = { code: '', team: '', name: '', loginName: '' };
type ClaimField = keyof typeof EMPTY;
/** A new server that has no admin yet. */
function Claim({ onAnswer }: { readonly onAnswer: (answer: SignInAnswer, team: string) => void }) {
  const [values, setValues] = useState(EMPTY);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const attempt = useTry();
  const field = (name: ClaimField): { readonly value: string; readonly onChange: (value: string) => void; readonly required: true } => ({ value: values[name], onChange: (value) => setValues((v) => ({ ...v, [name]: value })), required: true });
  const send = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const { code, team, name, loginName } = values;
    if ([code, team, name, loginName].some((v) => v.trim() === '')) { attempt.say('Fill in every box.'); return; }
    const problem = passwordProblem(password, again);
    if (problem) { attempt.say(problem); return; }
    const answer = await attempt.run(() => door.claim({ code: code.trim(), team: team.trim(), name: name.trim(), loginName: loginName.trim(), password }), "That claim code isn't right. Look at the server for the present one.");
    if (answer) onAnswer(answer, team.trim());
  };
  return (
    <DoorPage title="Set up your team" lead={<p>This server is new. Whoever has its claim code becomes the first admin. On the server, <code>sudo sales-suite claim-code</code> shows it.</p>}>
      <form className="tm-form" onSubmit={(e) => void send(e)} noValidate>
        <Entry label="Claim code" name="claim-code" autoFocus {...field('code')} />
        <Entry label="Name of the team" name="organization" hint="Such as the name of your company. Everybody sees it when they sign in." {...field('team')} />
        <Entry label="Your name" fill="name" name="name" {...field('name')} />
        <Entry label="Your sign-in name" fill="username" name="username" hint="Such as your e-mail address." {...field('loginName')} />
        <NewPassword label="Password" value={password} onChange={setPassword} again={again} onAgain={setAgain} names={[values.team, values.name, values.loginName]} />
        <TryAlert of={attempt} />
        <Button type="submit" variant="brand" stretch disabled={attempt.busy || attempt.until !== null}>Go On</Button>
      </form>
    </DoorPage>
  );
}

