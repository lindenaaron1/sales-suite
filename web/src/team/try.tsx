import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { SignInAnswer } from '../../../packages/platform/src/team-api.js';
import { InlineAlert } from '../ui';
import { DoorError } from './door';
import { useTeamMode } from './store';
import { howLong, wentWrong } from './words';

export interface Try {
  readonly busy: boolean;
  readonly error: string | null;
  /** Until this moment (as `Date.now()`) the server lets no new try through. */
  readonly until: number | null;
  readonly say: (error: string | null) => void;
  /** Runs one try. Null when it went wrong; the words for it are then in `error`. `usual` is for an answer without words. */
  readonly run: <T>(work: () => Promise<T>, usual: string) => Promise<T | null>;
  readonly over: () => void;
}

const waitOf = (answer: unknown): number | null => {
  const seconds = (answer as Partial<SignInAnswer> | null)?.waitSeconds;
  return typeof seconds === 'number' && seconds > 0 ? seconds : null;
};

export function useTry(): Try {
  const mode = useTeamMode();
  const [state, setState] = useState<Pick<Try, 'busy' | 'error' | 'until'>>({ busy: false, error: null, until: null });
  const busy = useRef(false);
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  const run = useCallback(async <T,>(work: () => Promise<T>, usual: string): Promise<T | null> => {
    if (busy.current) return null;
    busy.current = true;
    setState((s) => ({ ...s, busy: true }));
    const end = (error: string | null, wait: number | null): void => {
      busy.current = false;
      if (!gone.current) setState({ busy: false, error, until: wait === null ? null : Date.now() + wait * 1000 });
    };
    try {
      const answer = await work();
      const wait = waitOf(answer);
      end(wait === null ? null : usual, wait);
      return wait === null ? answer : null;
    } catch (e) {
      end(wentWrong(e, mode, usual), e instanceof DoorError ? e.waitSeconds : null);
      return null;
    }
  }, [mode]);
  const say = useCallback((error: string | null) => setState((s) => ({ ...s, error })), []);
  const over = useCallback(() => setState((s) => ({ ...s, until: null, error: null })), []);
  return { ...state, run, say, over };
}

/** The server's sentence names the wait as it was when it answered. Here the wait is counted down, so it is said once. */
const withoutWait = (text: string): string => text.replace(/ Try again in \d+ (?:seconds?|minutes?)\./, '');

/** What went wrong, and how long until the next try. */
export function TryAlert({ of }: { readonly of: Try }): ReactNode {
  if (of.until !== null) return <Countdown key={of.until} until={of.until} text={withoutWait(of.error ?? 'There were too many tries.')} onOver={of.over} />;
  return of.error ? <InlineAlert variant="error">{of.error}</InlineAlert> : null;
}

const left = (until: number): number => Math.max(0, Math.ceil((until - Date.now()) / 1000));
function Countdown({ until, text, onOver }: { readonly until: number; readonly text: string; readonly onOver: () => void }) {
  const [seconds, setSeconds] = useState(() => left(until));
  const [first] = useState(seconds);
  const over = useRef(onOver);
  over.current = onOver;
  useEffect(() => {
    const timer = setInterval(() => { const n = left(until); setSeconds(n); if (n === 0) over.current(); }, 250);
    return () => clearInterval(timer);
  }, [until]);
  // Read out once, and not again with every second.
  return (
    <InlineAlert variant="error">
      {text} <span aria-hidden="true">You can try again in <strong className="tm-countdown">{howLong(seconds)}</strong>.</span>
      <span className="slds-assistive-text">You can try again in {howLong(first)}.</span>
    </InlineAlert>
  );
}
