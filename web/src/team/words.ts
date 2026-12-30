import type { TeamMode } from '../../../packages/platform/src/team-api.js';
import { DoorError } from './door';

/** What to say when the program that holds the data doesn't answer. */
export const noAnswer = (mode: TeamMode): string => (mode === 'office' ? "The main computer doesn't answer. It may be switched off or asleep. As soon as it is back, this page goes on by itself."
  : mode === 'server' ? "The server doesn't answer. Check that this computer is online. As soon as it is back, this page goes on by itself."
    : 'Sales Suite does not answer. Check that it is still running, then try again. If it runs on a server of your own, start the connect file again.');

/** `125` -> `2 minutes 5 seconds`. */
export function howLong(seconds: number): string {
  const part = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
  if (seconds >= 3600) { const h = Math.floor(seconds / 3600); const m = Math.floor((seconds % 3600) / 60); return part(h, 'hour') + (m ? ` ${part(m, 'minute')}` : ''); }
  if (seconds >= 60) { const m = Math.floor(seconds / 60); const s = seconds % 60; return part(m, 'minute') + (s ? ` ${part(s, 'second')}` : ''); }
  return part(seconds, 'second');
}

/** One plain sentence for a try that went wrong. What the server says wins; `usual` is for an answer without words. */
export function wentWrong(error: unknown, mode: TeamMode, usual: string): string {
  if (!(error instanceof DoorError)) return error instanceof Error && error.message ? error.message : usual;
  if (error.status === 0 || error.status === 502 || error.status === 503 || error.status === 504) return error.message || noAnswer(mode);
  return error.message || (error.waitSeconds !== null || error.status === 429 ? 'There were too many tries.' : usual);
}
