import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import type { TeamState } from '../../../packages/platform/src/team-api.js';
import { mayLookAgain } from '../lib/look-again';
import { AfterRestore } from './AfterRestore';
import { Button, InlineAlert, SfArea, Spinner, useDismiss, useFocusTrap } from '../ui';
import { Invitation, INVITATION, tokenOf } from './Invitation';
import { DoorPage } from './Page';
import { askState, followMe, loadMe, signedIn, signOut, startAnew, stepOver, useTeam, type Team } from './store';
import { Steps } from './Steps';
import { TryAlert, useTry } from './try';
import { noAnswer } from './words';

const LOOK_EVERY_MS = 15_000;
const MY_SIGN_IN = '/settings/sign-in';
const OnlyMySignIn = lazy(() => import('../settings/team/OnlyMySignIn'));

/** Lets the program in once somebody is signed in. For one person on this computer it is always open. */
export function Gate({ children }: { readonly children: ReactNode }) {
  const team = useTeam();
  const { state, away, over, noApp } = team;
  const { pathname } = useLocation();
  const open = state?.step === 'in';
  const inTeam = state !== null && state.mode !== 'solo';
  useEffect(() => (open && inTeam ? followMe() : undefined), [open, inTeam]);
  if (state === null) return away ? <Away said={away.said} state={null} /> : <SfArea><Spinner /></SfArea>;
  if (!inTeam) return children;
  if (pathname === INVITATION) return <Invited state={state} />;
  if (!open) return away ? <Away said={away.said} state={state} /> : <Steps start={state.step} mode={state.mode} team={state.team} onIn={() => void signedIn()} />;
  if (state.afterRestore && !over) return away ? <Away said={away.said} state={state} /> : <AfterRestore team={state.team} me={team.me?.user.id ?? null} />;
  if (noApp && !over) {
    if (pathname === MY_SIGN_IN) return <><Suspense fallback={<SfArea><Spinner /></SfArea>}><OnlyMySignIn name={noApp.name} /></Suspense>{away ? <AwayBar text={away.said || noAnswer(state.mode)} /> : null}</>;
    return away ? <Away said={away.said} state={state} /> : <NoApp name={noApp.name} team={state.team} />;
  }
  return (
    <>
      {children}
      {over ? <Over team={team} state={state} /> : null}
      {away && !over ? <AwayBar text={away.said || noAnswer(state.mode)} /> : null}
    </>
  );
}

/** Signed in, but an admin hasn't switched any app on for them. */
function NoApp({ name, team }: { readonly name: string; readonly team: string | null }) {
  const leaving = useTry();
  const navigate = useNavigate();
  // As soon as an admin has switched one on, the program opens by itself.
  useEffect(() => {
    void loadMe();
    const timer = setInterval(() => { if (mayLookAgain()) void loadMe(); }, LOOK_EVERY_MS);
    return () => clearInterval(timer);
  }, []);
  return (
    <DoorPage title="You can't open any app yet" team={team}>
      <div className="tm-form">
        <p>{name ? `You are signed in as ${name}, but` : 'You are signed in, but'} no app is switched on for you. Ask an admin of your team.</p>
        <TryAlert of={leaving} />
        <div className="tm-row">
          <Button variant="brand" onClick={() => void loadMe()}>Look Again</Button>
          <Button onClick={() => void navigate(MY_SIGN_IN)}>My Sign-In</Button>
          <Button disabled={leaving.busy} onClick={() => void leaving.run(signOut, 'You are still signed in: Sales Suite did not answer. Try again.')}>Sign Out</Button>
        </div>
      </div>
    </DoorPage>
  );
}

/** Nobody is in yet and nothing answers. */
function Away({ said, state }: { readonly said: string; readonly state: TeamState | null }) {
  return (
    <DoorPage title="Waiting for your team's computer" team={state?.team}>
      <div className="tm-form">
        <p role="status">{said || noAnswer(state?.mode ?? 'office')}</p>
        <p className="st-waiting"><Spinner size="x-small" label="Looking again" />Looking again by itself.</p>
        <div><Button onClick={() => void askState()}>Look Now</Button></div>
      </div>
    </DoorPage>
  );
}

/** The same while somebody works: what they typed stays, and the line goes away by itself. */
function AwayBar({ text }: { readonly text: string }) {
  return createPortal(<SfArea><div className="tm-away" role="status"><InlineAlert variant="warning">{text}</InlineAlert></div></SfArea>, document.body);
}

/** The sign-in page over a page that stays as it is behind it. */
function Over({ team, state }: { readonly team: Team; readonly state: TeamState }) {
  const box = useRef<HTMLDivElement>(null);
  const title = useRef(document.title);
  // Asked before the boxes of the sign-in are there: the first of them takes the cursor.
  const before = useRef(document.activeElement);
  // Only this page hears of Escape now, and does nothing with it: a window behind it would close with what was typed.
  useDismiss(true, () => undefined);
  useLayoutEffect(() => {
    const page = document.getElementById('root');
    const { current: name } = title;
    const { current: at } = before;
    if (page) { page.inert = true; page.dataset['covered'] = ''; }
    return () => {
      if (page) { page.inert = false; delete page.dataset['covered']; }
      document.title = name;
      if (at instanceof HTMLElement && at.isConnected) at.focus();
    };
  }, []);
  useFocusTrap(box, true);
  const user = team.me?.user;
  return createPortal(
    <div ref={box} className="tm-over" role="dialog" aria-modal="true" aria-label="Sign in" tabIndex={-1}>
      {team.over === 'other' ? (
        <DoorPage title="Somebody else signed in" team={state.team}>
          <div className="tm-form">
            <p>In another tab of this browser somebody else signed in. This page still belongs to {user?.name ?? 'the person before'}.</p>
            <p>To go on here, sign in as {user?.name ?? 'that person'} again in the other tab. What was being written on this page is lost when you load it anew.</p>
            <div><Button variant="brand" onClick={() => startAnew()}>Load Anew</Button></div>
          </div>
        </DoorPage>
      ) : <Steps start={stepOver()} mode={state.mode} team={state.team} over={{ name: user?.name ?? null }} onIn={() => void signedIn()} />}
    </div>, document.body);
}

/** An invitation opens for whoever has its address, also where somebody else is signed in. */
function Invited({ state }: { readonly state: TeamState }) {
  const navigate = useNavigate();
  const { hash } = useLocation();
  const [token, setToken] = useState(() => tokenOf(window.location));
  const [next, setNext] = useState<TeamState['step'] | null>(null);
  useEffect(() => {
    // Another invitation, opened in the tab that shows this one: the browser loads nothing anew for it.
    const other = tokenOf({ hash });
    if (other !== '') { setToken(other); setNext(null); }
    // Nobody finds it later in the address or in the browser's history.
    void navigate(INVITATION, { replace: true });
  }, [hash, navigate]);
  if (next === null) return <Invitation key={token} token={token} mode={state.mode} onAnswer={(answer) => setNext(answer.step)} onLeave={() => void navigate('/', { replace: true })} />;
  return <Steps start={next} mode={state.mode} team={state.team} onIn={() => startAnew()} />;
}
