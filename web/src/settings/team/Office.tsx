import { useEffect, useState, type FormEvent } from 'react';
import type { OfficeView } from '../../../../packages/platform/src/team-api.js';
import { useUnsaved } from '../../lib/unsaved';
import { Copy } from '../../team/Copy';
import { Entry } from '../../team/SecretInput';
import { askState, startAnew } from '../../team/store';
import { howLong } from '../../team/words';
import { Badge, Button, Card, CheckboxToggle, Checkbox, Combobox, formatDateTime, Icon, Illustration, InlineAlert, Input, Modal, useArea, useToast } from '../../ui';
import { HOME_PAGE } from '../commands';
import type { SettingsPageProps } from '../Settings';
import { useAsk, useSaving, Waiting, type Asked } from './parts';
import { typedCode } from './Prove';
import { TurnOn } from './TurnOn';

const Guide = ({ server = false }: { readonly server?: boolean }) => <p><a href={`${HOME_PAGE}/blob/main/${server ? 'TEAM-GUIDE-AWS' : 'TEAM-GUIDE-OFFICE'}.md`} target="_blank" rel="noreferrer">Read the guide for teams</a></p>;

/** What the window of the installed program can do for a page: ask for a folder of its own computer, and join the team of somebody else. A browser can't, nor can a program that has joined a team. */
interface Desktop { readonly pickFolder?: () => Promise<string | null>; readonly joinTeam?: () => Promise<boolean> }
const desktop = (): Desktop | undefined => (window as { readonly salesSuite?: Desktop }).salesSuite;

/** For one person: what a team is, and the way there. */
export function TeamStart({ team, session }: SettingsPageProps) {
  const office = useAsk(team.office);
  const [open, setOpen] = useState(false);
  const view = office.data;
  return (
    <div className="st-cards">
      <Card title="Work as a team" icon="standard:groups">
        <div className="st-form">
          <p>Now Sales Suite is for you alone. Nobody signs in, and no other computer can reach it.</p>
          <p>In a team, everybody signs in with their own name. Records have owners, and you choose who sees what.</p>
          {view === null ? <Waiting of={office} />
              : view.canTurnOn ? (
                <>
                  <p>When you turn on team mode:</p>
                  <ul className="slds-list_dotted">
                    <li>This computer{view.computerName ? `, ${view.computerName},` : ''} holds the data for everybody. The others can work only while it is on.</li>
                    <li>All your records stay, and they stay yours. You become the first admin.</li>
                    <li>You sign in from now on too, with a password and a code from an authenticator app on your phone. You need a phone with such an app before you start. The apps are free.</li>
                    <li>Only computers in the same private network can reach it, and only encrypted. It never opens to the internet.</li>
                  </ul>
                  <p>You can turn it off again at any time. Then everything is yours alone again, and nothing is lost.</p>
                  <div><Button variant="brand" onClick={() => setOpen(true)}>Turn On Team Mode</Button></div>
                </>
              ) : <InlineAlert variant="info">Team mode is turned on in the installed program for Windows or Mac, or set up on a server of your own. It can't be turned on here.</InlineAlert>}
          <Guide />
        </div>
      </Card>
      {view?.canTurnOn ? <JoinTeam /> : null}
      {open && view ? <TurnOn team={team} name={session.user.name} email={session.user.email} view={view} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

/** The team is on another computer: this program joins it. The question itself is a window of the program, not of the page. */
function JoinTeam() {
  const join = desktop()?.joinTeam;
  return (
    <Card title="Join somebody else's team" icon="standard:connected_apps">
      <div className="st-form">
        <p>Did an admin send you a text that begins with "SalesSuiteTeam"? Copy the whole text first. Then {join ? 'press the button' : 'choose File, "Join a team…"'}, and press Join.</p>
        <p>Both computers must be in the same private network. Your own records stay on this computer, and you see them again when you leave the team.</p>
        {join ? <div><Button onClick={() => void join()}>Join a Team</Button></div> : null}
      </div>
    </Card>
  );
}

/** The office or the server that holds the data of the team. */
export function Office({ team, api, session, onChanged }: SettingsPageProps) {
  const office = useAsk(team.office);
  const view = office.data;
  // The text for joining is another one after the main computer or its connection changed: the card that shows it starts again.
  const [texts, setTexts] = useState(0);
  const { reload, set } = office;
  // The answer came at once, while the computer was still looking at its network: ask once more in a moment.
  useEffect(() => {
    if (!view?.looking) return undefined;
    const timer = setTimeout(reload, 1500);
    return () => clearTimeout(timer);
  }, [view, reload]);
  if (!view) return <Waiting of={office} />;
  const inOffice = view.mode === 'office';
  const changed = (next: OfficeView): void => { set(next); setTexts((n) => n + 1); };
  return (
    <div className="st-cards">
      {office.error ? <InlineAlert variant="error">{office.error}</InlineAlert> : null}
      <Reach view={view} office={office} team={team} onChanged={changed} />
      {inOffice ? <Connection key={texts} team={team} /> : null}
      <Backup key={`${view.backup.folder} ${view.backup.hour} ${view.backup.keep}`} view={view} office={office} team={team} />
      <Idle api={api} session={session} onChanged={onChanged} />
      {inOffice ? <Computers view={view} /> : null}
      {inOffice ? <NewConnection team={team} view={view} onChanged={changed} /> : null}
      {inOffice ? <TurnOff team={team} view={view} /> : null}
    </div>
  );
}

interface PartProps extends Pick<SettingsPageProps, 'team'> { readonly view: OfficeView; readonly office: Asked<OfficeView> }

/** One network of the main computer that nobody has called the office yet. */
type Network = NonNullable<OfficeView['otherNetworks']>[number];
/** Who was invited and has not joined yet holds a text that leads nowhere after the main computer or its connection changed. */
const INVITED_AGAIN = 'Whoever was invited and has not joined yet needs a new invitation: under "People", open the menu beside their name and choose "New Invitation".';

const NOT_AMONG_STRANGERS = 'Say yes only in a network of your own, such as the one in your office or at home. In a hotel, a café or a Wi-Fi for guests, press Cancel.';
/**
 * What an answer about the computer means for the networks it is in at this moment. The answer takes the ones that are
 * named here as networks of the office, and no other one.
 */
function withNetworks(name: string, networks: readonly Network[]): readonly string[] {
  if (networks.length === 0) return ['This answer makes no network a network of your office. If Sales Suite does not know the network this computer is in, it asks you about it afterwards.'];
  const named = networks.map((one) => `"${one.card}" (address ${one.address})`);
  const list = named.length === 1 ? named[0] : `${named.slice(0, -1).join(', ')} and ${named.at(-1)}`;
  return [
    networks.length === 1
      ? `Your yes also makes the network that ${name} is in at this moment a network of your office: the one of ${list}. Every computer in it can then reach the door of Sales Suite. It still lets in only who has joined your team and signs in.`
      : `Your yes also makes the networks that ${name} is in at this moment networks of your office: those of ${list}. Every computer in them can then reach the door of Sales Suite. It still lets in only who has joined your team and signs in.`,
    NOT_AMONG_STRANGERS,
  ];
}

/** What an admin says at the main computer itself before its door opens: the question, and what it means for everybody. `networks`: the ones the question is about. */
const SAY = {
  here: {
    button: 'This Is the Main Computer Now', title: 'This is the main computer now', yes: 'Yes, This Computer',
    words: (name: string, networks: readonly Network[]): readonly string[] => [
      `From now on ${name} holds the data of the team, and the others work through it.`,
      'The old main computer must stay off for good. Two main computers would each keep a part of your work, and nobody could put the two together again.',
      ...withNetworks(name, networks),
      'Afterwards nobody else can work until they have joined again: you give everybody the new text from "Connect another computer". On their computer they choose File, "Leave the team…", then File, "Join a team…".',
      INVITED_AGAIN,
    ],
  },
  same: {
    button: 'This Is Still the Main Computer', title: 'This is still the main computer', yes: 'Yes, the Same Computer',
    words: (name: string, networks: readonly Network[]): readonly string[] => [
      `Sales Suite can't tell by itself whether ${name} is still the computer that has been the main computer of your team. Its connection to the other computers is still there.`,
      'Say yes when this is the computer that has been the main computer of your team all along. Then nothing changes for the others, and they work on as before.',
      ...withNetworks(name, networks),
      'If the data of the team was brought to this computer from another one, press Cancel and choose "The Data Came From Another Computer".',
    ],
  },
  network: {
    button: 'This Is Our Office Network', title: 'This is our office network', yes: 'Yes, Our Network',
    words: (name: string, [network]: readonly Network[]): readonly string[] => [
      network
        ? `This is about one network: the one of "${network.card}", in which ${name} has the address ${network.address}. Every computer in it can then reach the door of Sales Suite. It still lets in only who has joined your team and signs in.`
        : `Every computer in the network that ${name} is in now can then reach the door of Sales Suite. It still lets in only who has joined your team and signs in.`,
      NOT_AMONG_STRANGERS,
    ],
  },
} as const;

/** Said in place of a button at a computer that is not the main computer: what is done there, and where that is. */
const atMain = (what: string, name: string): string => `${what} at the main computer of the team itself, ${name}.`;

function Reach({ view, office, team, onChanged }: PartProps & { readonly onChanged: (view: OfficeView) => void }) {
  const { busy, error, save } = useSaving();
  // The question keeps the networks it names: the answer is about those, also when the computer has got into another one meanwhile.
  const [asks, setAsks] = useState<{ readonly what: keyof typeof SAY; readonly networks: readonly Network[] } | null>(null);
  const inOffice = view.mode === 'office';
  // Only at the main computer itself an admin says what it is and which network is the office.
  const here = view.atMainComputer !== false;
  // Each network by itself. A program that names none is asked about the one it is in.
  const networks: readonly (Network | undefined)[] = view.otherNetworks ?? (view.otherNetwork ? [undefined] : []);
  const waitsForWord = view.waits === 'main-computer' || view.waits === 'same-computer';
  // While the computer itself is asked about, these are the networks that the answer would take with it.
  const present = view.otherNetworks ?? [];
  const awake = async (on: boolean): Promise<void> => { const answer = await save(() => team.keepAwake(on)); if (answer) office.set(answer.done); };
  const sayIt = async (): Promise<void> => {
    if (asks === null) return;
    const { what, networks: named } = asks;
    const answer = await save(() => (what === 'network' ? team.officeNetwork(named[0]) : team.mainComputerHere(what === 'same', named)));
    setAsks(null);
    if (!answer) return;
    // A new main computer has a new text for joining. The same computer and another network change nothing for those who joined.
    if (what === 'here') onChanged(answer.done); else office.set(answer.done);
  };
  return (
    <Card title={inOffice ? `The main computer: ${view.computerName}` : 'The server'} icon="standard:environment_hub" actions={<Button onClick={office.reload}>Look Again</Button>}>
      <div className="st-form">
        <p className={view.reachable ? 'st-connected-line' : 'st-problem-line'}><Icon name={view.reachable ? 'utility:success' : 'utility:warning'} size="small" variant="inherit" /><strong>{view.reachable ? (inOffice ? 'The other computers can reach it' : 'The team can reach it') : (inOffice ? "The other computers can't reach it" : "The team can't reach it")}</strong></p>
        {view.problem ? <p>{view.problem}</p> : null}
        {inOffice && here && view.waits === 'main-computer' ? <div><Button variant="brand" disabled={busy} onClick={() => setAsks({ what: 'here', networks: present })}>{SAY.here.button}</Button></div> : null}
        {inOffice && here && view.waits === 'same-computer' ? (
          <div className="tm-row">
            <Button variant="brand" disabled={busy} onClick={() => setAsks({ what: 'same', networks: present })}>{SAY.same.button}</Button>
            <Button disabled={busy} onClick={() => setAsks({ what: 'here', networks: present })}>The Data Came From Another Computer</Button>
          </div>
        ) : null}
        {inOffice && networks.length > 0 && !waitsForWord ? (
          <>
            {view.waits === 'network' ? null : <p>{here ? 'This computer' : view.computerName} is also in a network that nobody has called your office network. The door stays shut there.</p>}
            {here ? networks.map((network) => (
              <div className="tm-row" key={network ? `${network.card} ${network.address} ${network.range}` : 'this'}>
                <Button variant={view.waits === 'network' ? 'brand' : 'neutral'} disabled={busy} onClick={() => setAsks({ what: 'network', networks: network ? [network] : [] })}>{SAY.network.button}{network && networks.length > 1 ? `: ${network.card}` : ''}</Button>
                {network ? <span className="lb-weak">{networks.length > 1 ? '' : `${network.card}, `}address {network.address}</span> : null}
              </div>
            )) : <p>{atMain('An admin can call it your office network only', view.computerName)}</p>}
          </>
        ) : null}
        {inOffice && !here && waitsForWord ? <p>{atMain('An admin answers this', view.computerName)}</p> : null}
        {inOffice && view.firewallHint && !view.problem ? <p className="lb-weak">{view.firewallHint}</p> : null}
        {inOffice ? (
          <>
            <p>It holds the data for the team. The others can work only while it is on, awake and in the same private network, and while Sales Suite runs on it. A Wi-Fi for guests won't do.</p>
            {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
            <CheckboxToggle label="Keep it awake while it is plugged in" checked={view.keepAwake} disabled={busy} onText="On" offText="Off" onChange={(on) => void awake(on)} />
          </>
        ) : <p>It holds the data for the team. Everybody opens it in their browser and signs in.</p>}
        <Guide server={!inOffice} />
      </div>
      {asks ? (
        <Modal title={SAY[asks.what].title} onClose={() => setAsks(null)} footer={<><Button onClick={() => setAsks(null)}>Cancel</Button><Button variant="brand" disabled={busy} onClick={() => void sayIt()}>{SAY[asks.what].yes}</Button></>}>
          <div className="st-form st-form_narrow">{SAY[asks.what].words(view.computerName, asks.networks).map((line) => <p key={line}>{line}</p>)}</div>
        </Modal>
      ) : null}
    </Card>
  );
}

function Connection({ team }: Pick<SettingsPageProps, 'team'>) {
  const [text, setText] = useState<string | null>(null);
  const { busy, error, save } = useSaving();
  const show = async (): Promise<void> => { const answer = await save(team.connection); if (answer) setText(answer.done.text); };
  return (
    <Card title="Connect another computer" icon="standard:connected_apps">
      <div className="st-form">
        <p>For a new person, add them under "People": their invitation connects their computer too. This text is for somebody who can sign in already and wants to work on one more computer.</p>
        <p>There they install Sales Suite and open it. They copy the whole text, choose File, "Join a team…", and press Join. Then they sign in as always.</p>
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        {text ? <Copy text={text} label="Copy the text for another computer" autoFocus /> : <div><Button disabled={busy} onClick={() => void show()}>Show the Text</Button></div>}
      </div>
    </Card>
  );
}

/** The setting of the whole team: after so many minutes without a key or the mouse somebody has to sign in again. */
const IDLE = 'sign-out-after-minutes';
const IDLE_CHOICES = [15, 30, 60, 120, 240, 480, 720];
const IDLE_USUAL = 30;

export function Idle({ api, session, onChanged }: Pick<SettingsPageProps, 'api' | 'session' | 'onChanged'>) {
  const toast = useToast();
  const { busy, error, save } = useSaving();
  const now = Number(session.settings?.[IDLE] ?? IDLE_USUAL);
  const choose = async (minutes: number): Promise<void> => {
    if (minutes === now || !await save(() => api.keep(IDLE, minutes).then(() => true))) return;
    await onChanged();
    toast({ variant: 'success', title: `Everybody is signed out after ${howLong(minutes * 60)} now.` });
  };
  return (
    <Card title="Signing out by itself" icon="standard:password">
      <div className="st-form">
        <p>Whoever does nothing for this long has to sign in again. What they were writing stays.</p>
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        <Combobox label="Sign out after" disabled={busy} options={[...new Set([...IDLE_CHOICES, now])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: howLong(n * 60) }))} value={String(now)} onChange={(v) => void choose(Number(v ?? now))} />
      </div>
    </Card>
  );
}

const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? 'AM' : 'PM'}` }));
const KEEP = [7, 14, 30, 60, 90];
const sizeOf = (bytes: number): string => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);

function Backup({ view, office, team }: PartProps) {
  const { timeZone } = useArea();
  const toast = useToast();
  const { backup } = view;
  const inOffice = view.mode === 'office';
  const [folder, setFolder] = useState(backup.folder ?? '');
  const [hour, setHour] = useState(backup.hour);
  const [keep, setKeep] = useState(backup.keep);
  const { busy, error, save } = useSaving();
  const dirty = folder !== (backup.folder ?? '') || hour !== backup.hour || keep !== backup.keep;
  useUnsaved(dirty);
  const pick = desktop()?.pickFolder;
  // Where the backups go is set at the main computer itself: its folders are not another computer's to name.
  const here = !inOffice || view.atMainComputer !== false;
  const send = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const answer = await save(() => team.saveBackup({ folder: folder.trim() || null, hour, keep }));
    if (!answer) return;
    office.set(answer.done);
    toast({ variant: 'success', title: 'Saved.' });
  };
  const now = async (): Promise<void> => {
    const answer = await save(team.backUpNow);
    if (!answer) return;
    office.set(answer.done);
    const { last } = answer.done.backup;
    toast(last?.problem ? { variant: 'error', title: last.problem } : { variant: 'success', title: 'The backup is done.' });
  };
  const { last } = backup;
  return (
    <Card title="Daily backup" icon="standard:data_streams">
      <form className="st-form" onSubmit={(e) => void send(e)} noValidate>
        {last === null ? <InlineAlert variant="warning">{inOffice && !backup.folder ? 'There is no backup yet. Choose a folder, best on another disk or a USB stick that stays plugged in.' : 'There is no backup yet.'}</InlineAlert>
          : last.problem ? <InlineAlert variant="error">The last backup, {formatDateTime(last.at, timeZone)}, went wrong. {last.problem}</InlineAlert>
            : <p className="st-connected-line"><Icon name="utility:success" size="small" variant="inherit" /><span>The last backup was made {formatDateTime(last.at, timeZone)}{last.bytes ? ` (${sizeOf(last.bytes)})` : ''}.</span></p>}
        {last?.file ? <p className="lb-weak st-break">{last.file}</p> : null}
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        {inOffice && here ? (
          <>
            <Input label={`Folder on ${view.computerName}`} placeholder="D:\Backups" value={folder} onChange={setFolder} hint={pick ? undefined : `Type the whole path, as it is on ${view.computerName}.`} />
            {pick ? <div><Button icon="utility:open_folder" onClick={() => void pick().then((chosen) => { if (chosen) setFolder(chosen); })}>Choose a Folder</Button></div> : null}
          </>
        ) : null}
        {here ? null : <p>{backup.folder ? `The backups go to ${backup.folder} on ${view.computerName}. ` : ''}{atMain('Where and when they are made is set', view.computerName)}</p>}
        <Combobox label="Every day at" disabled={!here} options={HOURS} value={String(hour)} onChange={(v) => setHour(Number(v ?? hour))} />
        <Combobox label="Keep the backups of" disabled={!here} options={[...new Set([...KEEP, keep])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: n === 1 ? 'The last day' : `The last ${n} days` }))} value={String(keep)} onChange={(v) => setKeep(Number(v ?? keep))} />
        <p className="lb-weak">A backup holds everything: records, files and people. Whoever has it can read it, so keep it safe. </p>
        {inOffice ? (
          <>
            <p className="lb-weak">To put one back, choose File, "Restore…", on the main computer. To move to a new computer, install Sales Suite there and choose the same.</p>
            <p className="lb-weak">To move to a server of your own on AWS, follow <a href={`${HOME_PAGE}/blob/main/TEAM-GUIDE-AWS.md`} target="_blank" rel="noreferrer">the guide for teams on AWS</a>, at "Move here".</p>
          </>
        ) : <p className="lb-weak">To put one back, use <code>sudo sales-suite restore</code> on the server. To move to a computer in the office, copy the newest backup there and choose File, "Restore…".</p>}
        <div className="tm-row">{here ? <Button type="submit" variant="brand" disabled={!dirty || busy}>Save</Button> : null}<Button disabled={busy || dirty || (inOffice && !backup.folder)} onClick={() => void now()}>Back Up Now</Button></div>
      </form>
    </Card>
  );
}

function Computers({ view }: { readonly view: OfficeView }) {
  const { timeZone } = useArea();
  return (
    <Card title="Computers of the team" icon="standard:portal" flush>
      {view.computers.length === 0 ? <Illustration picture="none" title="No other computer has joined yet." /> : (
        <div className="st-scroll">
          <table className="st-table">
            <thead><tr><th scope="col">Computer</th><th scope="col">Address</th><th scope="col">Last seen</th></tr></thead>
            <tbody>{view.computers.map((c) => <tr key={`${c.name} ${c.address}`}><th scope="row">{c.name}</th><td>{c.address}</td><td>{formatDateTime(c.lastSeenAt, timeZone)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** After a backup was lost or a joined computer was stolen: what they hold doesn't reach this computer any more. */
function NewConnection({ team, view, onChanged }: Pick<PartProps, 'team' | 'view'> & { readonly onChanged: (view: OfficeView) => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const { busy, error, say, save } = useSaving();
  const close = (): void => { setOpen(false); setPassword(''); setCode(''); say(null); };
  const send = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (password === '' || code.trim() === '') { say('Type your password and the code from your phone.'); return; }
    const answer = await save(() => team.newConnection(password, typedCode(code)));
    if (!answer) return;
    close();
    onChanged(answer.done);
    toast({ variant: 'success', title: 'The new connection is made. Give everybody the new text.' });
  };
  return (
    <Card title="Make a new connection" icon="standard:password">
      <div className="st-form">
        <p>Do this when a backup was lost or stolen, or a computer that had joined the team. Whoever has it then finds no way to {view.computerName} with it any more. Do it again after you put back a backup that is older than the last new connection.</p>
        <p>Everybody but you is signed out at once. Nobody else can work until they have done this on their computer: choose File, "Leave the team…", then File, "Join a team…" with the new text you give them, and sign in again. Their passwords stay as they are. {INVITED_AGAIN}</p>
        <p>After a lost or stolen backup also reset the password and the second step of everybody, under "People", and change your own under "My sign-in": a backup holds what the sign-in checks them against.</p>
        {view.atMainComputer === false ? <p>{atMain('A new connection is made', view.computerName)}</p> : <div><Button variant="destructive" onClick={() => setOpen(true)}>Make a New Connection</Button></div>}
      </div>
      {open ? (
        <Modal title="Make a new connection" onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button type="submit" form="team-new-connection" variant="destructive" disabled={busy}>Make It</Button></>}>
          <form id="team-new-connection" className="st-form st-form_narrow" onSubmit={(e) => void send(e)} noValidate>
            <p>The other computers are cut off until each of them has left the team and joined again with the new text. You find it afterwards under "Connect another computer".</p>
            <Entry label="Your password" required secret fill="current-password" name="password" value={password} onChange={setPassword} autoFocus />
            <Entry label="The code from your phone" required numbers fill="one-time-code" name="code" value={code} onChange={setCode} />
            {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
          </form>
        </Modal>
      ) : null}
    </Card>
  );
}

function TurnOff({ team, view }: Pick<PartProps, 'team' | 'view'>) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const { busy, error, say, save } = useSaving();
  const send = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (password === '' || code.trim() === '') { say('Type your password and the code from your phone.'); return; }
    if (await save(() => team.turnOff(password, typedCode(code)))) startAnew('/settings/team');
  };
  const close = (): void => { setOpen(false); setPassword(''); setCode(''); say(null); };
  return (
    <Card title="Turn off team mode" icon="standard:settings">
      <div className="st-form">
        <p>The other computers are cut off at once, and everybody is signed out. Every record, file and person stays. After that {view.computerName} works for one person without signing in, as before. <Badge tone="lightest">Nothing is deleted</Badge></p>
        <div><Button variant="destructive" onClick={() => setOpen(true)}>Turn Off Team Mode</Button></div>
      </div>
      {open ? (
        <Modal title="Turn off team mode" onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button type="submit" form="team-off" variant="destructive" disabled={busy}>Turn Off</Button></>}>
          <form id="team-off" className="st-form st-form_narrow" onSubmit={(e) => void send(e)} noValidate>
            <p>Who sits at {view.computerName} afterwards sees every record, because nobody signs in any more.</p>
            <Entry label="Your password" required secret fill="current-password" name="password" value={password} onChange={setPassword} autoFocus />
            <Entry label="The code from your phone" required numbers fill="one-time-code" name="code" value={code} onChange={setCode} />
            {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
          </form>
        </Modal>
      ) : null}
    </Card>
  );
}
