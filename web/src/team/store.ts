// Whether this program belongs to a team, and who is signed in. One for the whole page.
import { useSyncExternalStore } from 'react';
import { API_BASE, type SessionView } from '../../../packages/platform/src/api.js';
import type { TeamMode, TeamState } from '../../../packages/platform/src/team-api.js';
import { onDesignChanges } from '../lib/design-changes';
import { sinceAction } from '../lib/look-again';
import { onOwnApps } from '../lib/own-apps-changed';
import { forgetAll, hasUnsaved } from '../lib/unsaved';
import { door, DoorError } from './door';
import { keptFetch } from './guard';

const SOLO: TeamState = { mode: 'solo', step: 'in', team: null };
const LOOK_EVERY_MS = 5_000;

export interface Team {
  /** Null until the first answer. */
  readonly state: TeamState | null;
  /** The program holding the data doesn't answer; `said` is what stands in its place, when it said something. */
  readonly away: { readonly said: string } | null;
  /** The sign-in page covers what the person was doing. `other`: somebody else is signed in now. */
  readonly over: 'sign-in' | 'other' | null;
  /** The person who is signed in, once a page asked. Only in team mode. */
  readonly me: SessionView | null;
  /** This person is signed in, but no app is switched on for them. The name is empty when the program didn't say it. */
  readonly noApp: { readonly name: string } | null;
  /** Who is signed in could not be asked, though the program is there. It is asked again by itself. */
  readonly notLoaded: boolean;
}

let now: Team = { state: null, away: null, over: null, me: null, noApp: null, notLoaded: false };
const listeners = new Set<() => void>();
function set(change: Partial<Team>): void {
  now = { ...now, ...change };
  for (const one of [...listeners]) one();
}
export const teamNow = (): Team => now;
const listen = (then: () => void): (() => void) => { listeners.add(then); return () => void listeners.delete(then); };
export const useTeam = (): Team => useSyncExternalStore(listen, teamNow, teamNow);
export const teamMode = (): TeamMode => now.state?.mode ?? 'solo';
export const useTeamMode = (): TeamMode => useTeam().state?.mode ?? 'solo';

// ---------------------------------------------------------------- reaching the program

let looking: ReturnType<typeof setTimeout> | undefined;
let asking: Promise<TeamState | null> | null = null;

/** Nothing answered yet, and the pages are drawn as for one person meanwhile. */
let guessed = false;

/** Null when there is no answer; then it looks again by itself until there is one. */
export function askState(): Promise<TeamState | null> {
  asking ??= door.state().then(
    (state) => { guessed = false; settle(state); return state; },
    (error: unknown) => {
      const { status, message } = error instanceof DoorError ? error : new DoorError(0, '');
      clearTimeout(looking);
      looking = setTimeout(() => void askState(), LOOK_EVERY_MS);
      // Not reached at the first try: the pages of one person say it in their own words.
      if (now.state === null && status === 0) { guessed = true; set({ state: SOLO }); return SOLO; }
      if (!guessed) set({ away: { said: message } });
      return null;
    },
  ).finally(() => { asking = null; });
  return asking;
}
function settle(state: TeamState): void {
  clearTimeout(looking);
  // Somebody was at work: their page stays as it is, with what they typed, and the sign-in comes over it.
  if (state.step !== 'in' && now.state?.step === 'in' && now.state.mode !== 'solo') { set({ away: null }); cover(state.step); }
  else set({ state, away: null });
}

/** What the sign-in page over a page goes by, as the page itself still counts as signed in. */
let step: TeamState['step'] = 'sign-in';
export const stepOver = (): TeamState['step'] => step;

// ---------------------------------------------------------------- signing in again over a page

let waiting: { readonly promise: Promise<'again'>; readonly done: () => void } | null = null;

/** Shows the sign-in page over the page. What waits for it goes on once the person is back. */
function cover(next: TeamState['step']): Promise<'again'> {
  if (waiting) return waiting.promise;
  let done = (): void => undefined;
  const promise = new Promise<'again'>((go) => { done = () => go('again'); });
  waiting = { promise, done };
  step = next;
  set({ over: 'sign-in' });
  return promise;
}

async function signedOut(): Promise<'still' | 'again'> {
  for (;;) {
    if (waiting) return waiting.promise;
    const state = await askState();
    if (state) return state.step === 'in' ? 'still' : cover(state.step);
    // No answer: the page says that the computer is away, and nobody is asked to sign in at a program that isn't there.
    await new Promise((go) => { setTimeout(go, LOOK_EVERY_MS); });
  }
}

/** `no-app`: somebody is signed in for whom no app is switched on. */
const personNow = async (): Promise<SessionView | 'no-app' | null> => {
  const res = await inner(`${API_BASE}/session`, { cache: 'no-store', headers: { accept: 'application/json' } });
  return res.ok ? (await res.json()) as SessionView : res.status === 403 ? 'no-app' : null;
};

/** After the last step of the sign-in. The same person goes on where they were; for somebody else everything starts anew. */
export async function signedIn(): Promise<void> {
  if (now.over === null) {
    set({ me: null, noApp: null });
    await askState();
    tellTabs();
    return;
  }
  const next = await personNow().catch(() => null);
  if (next === 'no-app' || (now.me && next && next.user.id !== now.me.user.id)) { startAnew(); return; }
  // A backup was restored meanwhile: an admin looks at the people first, and the page behind shows data that is gone.
  if ((await askState())?.afterRestore) { startAnew(); return; }
  if (next) set({ me: next });
  goOn();
  tellTabs();
}
function goOn(): void {
  const { done } = waiting ?? {};
  waiting = null;
  set({ over: null });
  done?.();
}
/** Everything on the page belongs to the person before. */
export function startAnew(address = '/'): void {
  forgetAll();
  tellTabs();
  window.location.assign(address);
}

export async function signOut(): Promise<void> {
  await door.signOut();
  tabs?.postMessage(SIGNED_OUT);
  startAnew();
}

// ---------------------------------------------------------------- other tabs of this browser

/** Somebody pressed "Sign out", which is more than being signed out for doing nothing. */
const SIGNED_OUT = 'signed-out';
const tabs = typeof window !== 'undefined' && 'BroadcastChannel' in window ? new BroadcastChannel('sales-suite-sign-in') : null;
function tellTabs(): void { if (teamMode() !== 'solo') tabs?.postMessage('changed'); }
/** While new recovery codes stand here, nothing that happens in another tab or that an admin changes takes them away. */
let held = false;
export const holdPage = (on: boolean): void => { held = on; };

async function lookAtTabs(said?: unknown): Promise<void> {
  const { state, me } = now;
  if (!state || held) return;
  const next = await door.state().catch(() => null);
  if (!next || held) return;
  // One person made a team of it in another tab, or a team became one person again.
  if (next.mode !== state.mode) { if (next.step === 'in') { set({ state: next }); goOn(); } return; }
  if (next.mode === 'solo') return;
  if (state.step !== 'in') { if (next.step === 'in') set({ state: next }); return; }
  if (next.step !== 'in') {
    // Nothing of the person who left stays behind the sign-in page, unless they were writing something here.
    if (said === SIGNED_OUT && !hasUnsaved()) window.location.assign('/');
    else void signedOut();
    return;
  }
  const person = await personNow().catch(() => null);
  if (person === 'no-app') { goOn(); void loadMe(); return; }
  if (!person) return;
  if (me && person.user.id !== me.user.id) set({ over: 'other' });
  else if (now.over) goOn();
}

// ---------------------------------------------------------------- the person

/** Somebody without an app has no session view, but the names of the team are open to everybody in it. */
async function ownName(): Promise<string> {
  const res = await fetch(`${API_BASE}/team/names`, { cache: 'no-store', headers: { accept: 'application/json' } }).catch(() => null);
  const names = res?.ok ? (await res.json()) as readonly { readonly name: string; readonly me?: boolean }[] : [];
  return names.find((n) => n.me)?.name ?? '';
}

let loading: Promise<void> | null = null;
let again: ReturnType<typeof setTimeout> | undefined;
export function loadMe(): Promise<void> {
  if (held) return Promise.resolve();
  clearTimeout(again);
  loading ??= (async () => {
    const res = await fetch(`${API_BASE}/session`, { cache: 'no-store', headers: { accept: 'application/json' } });
    if (res.ok) set({ me: (await res.json()) as SessionView, noApp: null, notLoaded: false });
    else if (res.status === 403) set({ me: null, noApp: { name: await ownName() }, notLoaded: false });
    else throw new Error(String(res.status));
  })().catch(() => {
    if (now.me || now.noApp) return;
    set({ notLoaded: true });
    again = setTimeout(() => void loadMe(), LOOK_EVERY_MS);
  }).finally(() => { loading = null; });
  return loading;
}

/** Keeps who is signed in up to date while the program is open: their name, apps and rights can be changed by an admin. */
export function followMe(): () => void {
  void loadMe();
  const ends = [onOwnApps(() => void loadMe()), onDesignChanges(() => void loadMe())];
  return () => { clearTimeout(again); ends.forEach((end) => end()); };
}

// ---------------------------------------------------------------- start

let inner: typeof fetch = (...args) => fetch(...args);

/** Before anything else is sent, and below the guard against double saves: a save that waits for the sign-in is still one save. */
export function installTeam(): void {
  inner = window.fetch.bind(window);
  window.fetch = keptFetch(inner, { mode: teamMode, signedOut, lost: () => { if (!now.away) void askState(); }, sinceAction });
  if (tabs) tabs.onmessage = (e: MessageEvent<unknown>) => void lookAtTabs(e.data);
  // A page that "Back" brings out of the browser's memory shows what was there before: who is signed in now?
  window.addEventListener('pageshow', (e) => { if (e.persisted) void lookAtTabs(SIGNED_OUT); });
  void askState();
}
