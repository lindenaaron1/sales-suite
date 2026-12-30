import { useState, type FormEvent } from 'react';
import type { EarlierPerson, OfficeView, TurningOnView } from '../../../../packages/platform/src/team-api.js';
import { messageOf } from '../../sales/api/client';
import { Authenticator } from '../../team/Authenticator';
import { RecoveryCodes } from '../../team/RecoveryCodes';
import { Entry, NewPassword, passwordProblem } from '../../team/SecretInput';
import { askState, signedIn } from '../../team/store';
import { Button, Checkbox, InlineAlert, Modal } from '../../ui';
import type { SettingsPageProps } from '../Settings';
import { useAsk, useSaving, Waiting } from './parts';

/** For a program that doesn't say itself what its computer will ask. */
const FIREWALL_WORDS = 'Windows may ask whether Sales Suite may be reached, and call the program Node.js JavaScript Runtime. That is the part of Sales Suite that the others talk to. If the question shows boxes, tick "Private networks" only. Then press "Allow". You need to be an administrator of this computer. A Mac may ask about "node": press "Allow". Sales Suite itself lets in only your own office network.';

/** Turns team mode on: the form, the app on the phone, the recovery codes. Nothing changes before the last button, so the window can be closed at every step. */
export function TurnOn({ team, name, email, view, onClose }: Pick<SettingsPageProps, 'team'> & { readonly name: string; readonly email: string; readonly view: OfficeView; readonly onClose: () => void }) {
  const earlier = useAsk(team.earlier);
  const [values, setValues] = useState({ team: '', name: name === 'Owner' ? '' : name, loginName: email });
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [back, setBack] = useState<ReadonlySet<string>>(new Set());
  const [agreed, setAgreed] = useState(false);
  const [made, setMade] = useState<TurningOnView | null>(null);
  const [codes, setCodes] = useState<readonly string[] | null>(null);
  const { busy, error, say, save } = useSaving();
  const set = (change: Partial<typeof values>): void => setValues((v) => ({ ...v, ...change }));
  const toForm = (words: string | null): void => { setMade(null); setCodes(null); say(words); };
  const send = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (Object.values(values).some((v) => v.trim() === '')) { say('Fill in every box.'); return; }
    const problem = passwordProblem(password, again);
    if (problem) { say(problem); return; }
    if (!agreed) { say('Tick the box at the end to confirm.'); return; }
    const answer = await save(() => team.turnOn({ team: values.team.trim(), name: values.name.trim(), loginName: values.loginName.trim(), password, again: [...back] }));
    if (answer) setMade(answer.done);
  };
  const finish = async (): Promise<void> => {
    let words = '';
    const answer = await save(() => team.finishOn(made?.start ?? '').catch((e: unknown) => { words = messageOf(e); throw e; }));
    // It may be on although the answer was lost on its way.
    if (answer || (await askState())?.mode !== 'solo') { await signedIn(); return; }
    toForm(`${words} You get new recovery codes then. The ones you saved just now don't count.`);
  };
  const cancel = <Button onClick={onClose}>Cancel</Button>;
  if (codes) {
    return (
      <Modal title="Your recovery codes" onClose={onClose} footer={cancel}>
        <div className="tm-form">
          <InlineAlert variant="info">Team mode isn't on yet. It goes on with the button below the codes.</InlineAlert>
          <RecoveryCodes codes={codes} name={values.name.trim()} doneLabel="Turn On Team Mode" busy={busy} onDone={() => void finish()} />
        </div>
      </Modal>
    );
  }
  if (made) {
    return (
      <Modal title="Set up your second step" onClose={onClose} footer={<><Button onClick={() => toForm(null)}>Back</Button>{cancel}</>}>
        <div className="tm-form">
          <p>Besides your password, Sales Suite asks for a code from your phone. So nobody gets in who only knows your password.</p>
          <Authenticator made={made} confirm={(code) => team.confirmOn(code, made.start)} onCodes={setCodes} onLost={() => toForm(null)} />
        </div>
      </Modal>
    );
  }
  if (!earlier.data) return <Modal title="Turn on team mode" onClose={onClose} footer={cancel}><Waiting of={earlier} /></Modal>;
  return (
    <Modal title="Turn on team mode" onClose={onClose} footer={<>{cancel}<Button type="submit" form="team-on" variant="brand" disabled={busy}>Go On</Button></>}>
      <form id="team-on" className="st-form st-form_narrow" onSubmit={(e) => void send(e)} noValidate>
        <p>You are the first admin. Next you set up an app on your phone, so have it at hand.</p>
        <Entry label="Name of the team" required name="organization" autoFocus hint="Such as the name of your company. Everybody sees it when they sign in." value={values.team} onChange={(v) => set({ team: v })} />
        <Entry label="Your name" required fill="name" name="name" value={values.name} onChange={(v) => set({ name: v })} />
        <Entry label="Your sign-in name" required fill="username" name="username" hint="Such as your e-mail address." value={values.loginName} onChange={(v) => set({ loginName: v })} />
        <NewPassword label="Password" value={password} onChange={setPassword} again={again} onAgain={setAgain} names={Object.values(values)} />
        {earlier.data.length > 0 ? <Earlier people={earlier.data} ticked={back} onTicked={setBack} /> : null}
        {view.firewallHint === null ? null : <InlineAlert variant="info">{view.firewallHint ?? FIREWALL_WORDS}</InlineAlert>}
        <Checkbox label={`${view.computerName || 'This computer'} shall hold the data for the team, and I sign in from now on`} checked={agreed} onChange={setAgreed} />
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      </form>
    </Modal>
  );
}

/** The people of a team that was turned off. They still have their passwords, so nobody comes back by themself. */
function Earlier({ people, ticked, onTicked }: { readonly people: readonly EarlierPerson[]; readonly ticked: ReadonlySet<string>; readonly onTicked: (ticked: ReadonlySet<string>) => void }) {
  const tick = (id: string, on: boolean): void => { const next = new Set(ticked); if (on) next.add(id); else next.delete(id); onTicked(next); };
  return (
    <fieldset className="slds-form-element tm-earlier">
      <legend className="slds-form-element__legend slds-form-element__label">Who of your team before may sign in again?</legend>
      <p>They have their passwords and phones from then. Nobody comes back whom you don't tick here. You can also bring them back later, in Settings, "People".</p>
      <ul className="tm-ticks">
        {people.map((p) => (
          <li key={p.id}>
            <Checkbox label={`${p.name} (${p.loginName}), ${p.role}`} checked={ticked.has(p.id)} onChange={(on) => tick(p.id, on)} />
            {p.admin ? <p>An admin sees and changes everything.</p> : null}
            {p.state === 'invited' ? <p>Had not joined yet, and needs a new invitation.</p> : null}
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
