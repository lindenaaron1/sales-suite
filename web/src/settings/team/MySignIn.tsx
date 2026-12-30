import { useState, type FormEvent } from 'react';
import type { AuthenticatorView } from '../../../../packages/platform/src/team-api.js';
import { Authenticator, figures } from '../../team/Authenticator';
import { door } from '../../team/door';
import { RecoveryCodes } from '../../team/RecoveryCodes';
import { Entry, NewPassword, passwordProblem } from '../../team/SecretInput';
import { TryAlert, useTry } from '../../team/try';
import { useUnsaved } from '../../lib/unsaved';
import { Button, Card, ConfirmModal, InlineAlert, Modal, useToast } from '../../ui';
import type { SettingsPageProps } from '../Settings';
import { SessionTable, useAsk, useSaving, Waiting } from './parts';
import { typedCode } from './Prove';

type MineProps = Pick<SettingsPageProps, 'team'> & { readonly session: { readonly user: Pick<SettingsPageProps['session']['user'], 'name' | 'email'> } };
/** Everybody's own page: password, a new phone, codes for a lost phone, and where they are signed in. */
export function MySignIn(props: MineProps) {
  return <div className="st-cards"><Password {...props} /><NewPhone {...props} /><Codes {...props} /><MySessions {...props} /></div>;
}

/** What ended together with the old password or phone. */
const elsewhere = (keysEnded: number): string => `Everywhere else you were signed out${keysEnded === 0 ? '' : keysEnded === 1 ? ', and the key of your AI program ended' : `, and the ${keysEnded} keys of your AI programs ended`}.`;

function Password({ session }: MineProps) {
  const toast = useToast();
  const [old, setOld] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const attempt = useTry();
  useUnsaved(old !== '' || next !== '');
  const send = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (old === '') { attempt.say('Type your present password.'); return; }
    const problem = passwordProblem(next, again);
    if (problem) { attempt.say(problem); return; }
    const changed = await attempt.run(() => door.password(old, next), 'The new password was not taken. Choose another one.');
    if (!changed) return;
    setOld(''); setNext(''); setAgain('');
    toast({ variant: 'success', title: 'Your password was changed.', message: elsewhere(changed.keysEnded ?? 0) });
  };
  return (
    <Card title="Password" icon="standard:password">
      <form className="st-form st-form_narrow" onSubmit={(e) => void send(e)} noValidate>
        <Entry label="Present password" required secret fill="current-password" name="old" value={old} onChange={setOld} />
        <NewPassword value={next} onChange={setNext} again={again} onAgain={setAgain} names={[session.user.name, session.user.email]} />
        <TryAlert of={attempt} />
        <div><Button type="submit" variant="brand" disabled={attempt.busy || attempt.until !== null}>Change Password</Button></div>
      </form>
    </Card>
  );
}

function NewPhone({ session }: MineProps) {
  const [open, setOpen] = useState(false);
  return (
    <Card title="New phone" icon="standard:portal">
      <div className="st-form">
        <p>Do you have a new phone, or another authenticator app? Set it up here. The old one gives you no codes for Sales Suite any more after that, and you get new recovery codes.</p>
        <div><Button onClick={() => setOpen(true)}>Set Up a New Phone</Button></div>
      </div>
      {open ? <PhoneWindow name={session.user.name} onClose={() => setOpen(false)} /> : null}
    </Card>
  );
}
function PhoneWindow({ name, onClose }: { readonly name: string; readonly onClose: () => void }) {
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [made, setMade] = useState<AuthenticatorView | null>(null);
  const [codes, setCodes] = useState<{ readonly codes: readonly string[]; readonly keysEnded: number } | null>(null);
  const attempt = useTry();
  const send = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (password === '') { attempt.say('Type your password.'); return; }
    const view = await attempt.run(() => door.authenticator({ password, ...(code.trim() !== '' && { code: typedCode(code) }) }), "The password or the code isn't right.");
    // Each code works once.
    if (view) setMade(view); else setCode('');
  };
  // The old phone has stopped: the window closes only with the tick.
  if (codes) return <Modal title="Your new recovery codes" onClose={() => undefined} className="tm-codes-window"><RecoveryCodes codes={codes.codes} name={name} doneLabel="Done" onDone={() => { onClose(); toast({ variant: 'success', title: 'Your new phone is set up.', message: elsewhere(codes.keysEnded) }); }} /></Modal>;
  if (made) {
    return (
      <Modal title="Set up your new phone" onClose={onClose}>
        <p>Until you type a code from the new phone here, the old one goes on working.</p>
        <Authenticator made={made} onCodes={(next, keysEnded) => setCodes({ codes: next, keysEnded })} onLost={onClose} />
      </Modal>
    );
  }
  return (
    <Modal title="Set up a new phone" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" form="new-phone" variant="brand" disabled={attempt.busy || attempt.until !== null}>Go On</Button></>}>
      <form id="new-phone" className="st-form" onSubmit={(e) => void send(e)} noValidate>
        <p>First show that it is you.</p>
        <Entry label="Your password" required secret fill="current-password" name="password" value={password} onChange={setPassword} autoFocus />
        <Entry label="A code from the old phone, or a recovery code" name="code" value={code} onChange={setCode} hint="Did you sign in with a recovery code just now? Then leave this empty." />
        <TryAlert of={attempt} />
      </form>
    </Modal>
  );
}

function Codes({ session }: MineProps) {
  const [open, setOpen] = useState(false);
  return (
    <Card title="Recovery codes" icon="standard:reset_password">
      <div className="st-form">
        <p>If you lose your phone, a recovery code lets you in instead of the code from your app. Each one works once. Make new ones when you have used some, or when somebody may have seen them. The old ones stop then.</p>
        <div><Button onClick={() => setOpen(true)}>Make New Codes</Button></div>
      </div>
      {open ? <CodesWindow name={session.user.name} onClose={() => setOpen(false)} /> : null}
    </Card>
  );
}
function CodesWindow({ name, onClose }: { readonly name: string; readonly onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<readonly string[] | null>(null);
  const attempt = useTry();
  const send = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (password === '' || !/^\d{6}$/.test(figures(code))) { attempt.say('Type your password and the six figures that the app shows.'); return; }
    const made = await attempt.run(() => door.recoveryCodes(password, figures(code)), "The password or the code isn't right.");
    // Each code of the app works once.
    if (made) setCodes(made.codes); else setCode('');
  };
  // Once they are shown the old ones have stopped: the window closes only with the tick.
  if (codes) return <Modal title="Your new recovery codes" onClose={() => undefined} className="tm-codes-window"><RecoveryCodes codes={codes} name={name} doneLabel="Done" onDone={onClose} /></Modal>;
  return (
    <Modal title="Make new recovery codes" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" form="new-codes" variant="brand" disabled={attempt.busy || attempt.until !== null}>Make New Codes</Button></>}>
      <form id="new-codes" className="st-form" onSubmit={(e) => void send(e)} noValidate>
        <p>The codes you have now stop working.</p>
        <Entry label="Your password" required secret fill="current-password" name="password" value={password} onChange={setPassword} autoFocus />
        <Entry label="The six figures that the app shows now" required numbers fill="one-time-code" name="code" maxLength={9} value={code} onChange={setCode} />
        <TryAlert of={attempt} />
      </form>
    </Modal>
  );
}

function MySessions({ team }: MineProps) {
  const toast = useToast();
  const sessions = useAsk(team.sessions);
  const { busy, error, save } = useSaving();
  const [asked, setAsked] = useState(false);
  const rows = sessions.data;
  const others = rows?.filter((s) => !s.current).length ?? 0;
  const end = async (work: () => Promise<unknown>, title: string): Promise<void> => {
    const answer = await save(work);
    const { keysEnded = 0 } = (answer?.done ?? {}) as { readonly keysEnded?: number };
    if (answer) toast({ variant: 'success', title, ...(keysEnded > 0 && { message: elsewhere(keysEnded) }) });
    setAsked(false);
    sessions.reload();
  };
  return (
    <Card title="Where you are signed in" icon="standard:environment_hub" flush actions={others > 0 ? <Button onClick={() => setAsked(true)}>End All Others</Button> : undefined}>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      {rows ? <SessionTable rows={rows} busy={busy} onEnd={(row) => void end(() => team.endSession(row.id), 'It was signed out there.')} /> : <Waiting of={sessions} />}
      <p className="st-more lb-weak">Is there one you don't know? End it, and change your password.</p>
      {asked ? <ConfirmModal title="End all others" confirmLabel="End" busy={busy} onCancel={() => setAsked(false)} onConfirm={() => void end(team.endOtherSessions, 'You are signed in only here now.')}>You stay signed in here. Everywhere else you have to sign in again. The keys of your AI programs end too, because they lie on those computers: make new ones where you still need them.</ConfirmModal> : null}
    </Card>
  );
}
