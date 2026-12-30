import type { ApiError } from '../../../packages/platform/src/api.js';
import type { FieldError } from '../../../packages/platform/src/contracts.js';
import type { AuthenticatorView, InvitationView, RecoveryCodesView, SignInAnswer, TeamState } from '../../../packages/platform/src/team-api.js';
import { REPEATABLE } from '../lib/write-guard';

export const DOOR = '/api/team';

/** An answer of the sign-in that is not a success. `status` 0: there was none. */
export class DoorError extends Error {
  constructor(readonly status: number, message: string, readonly waitSeconds: number | null = null, readonly errors: readonly FieldError[] = []) {
    super(message);
    this.name = 'DoorError';
  }
}

const MOST_WAIT_S = 24 * 3600;
const secondsOf = (value: unknown): number | null => { const n = Number(value ?? NaN); return Number.isFinite(n) && n > 0 ? Math.min(Math.ceil(n), MOST_WAIT_S) : null; };

export async function askDoor<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    // Marked as repeatable: the same wrong password again is a new try and needs a new answer.
    res = await fetch(`${DOOR}${path}`, {
      method, cache: 'no-store', ...(signal && { signal }),
      headers: { accept: 'application/json', ...(method !== 'GET' && { 'content-type': 'application/json', [REPEATABLE]: '1' }) },
      ...(method !== 'GET' && { body: JSON.stringify(body ?? {}) }),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new DoorError(0, '');
  }
  let answer: unknown = null;
  try { answer = JSON.parse(await res.text()) as unknown; } catch { /* a page of something in front of the program */ }
  if (res.ok && answer !== null) return answer as T;
  const said = (typeof answer === 'object' && answer !== null ? answer : {}) as Partial<ApiError> & { readonly waitSeconds?: unknown };
  throw new DoorError(res.status, said.message ?? '', secondsOf(said.waitSeconds) ?? secondsOf(res.headers.get('retry-after')), said.errors ?? []);
}

export const door = {
  state: (signal?: AbortSignal) => askDoor<TeamState>('GET', '/state', undefined, signal),
  signIn: (loginName: string, password: string) => askDoor<SignInAnswer>('POST', '/sign-in', { loginName, password }),
  secondStep: (code: string) => askDoor<SignInAnswer>('POST', '/second-step', { code }),
  signOut: () => askDoor<unknown>('POST', '/sign-out'),
  password: (old: string, next: string) => askDoor<{ readonly keysEnded?: number }>('PUT', '/password', { old, next }),
  invitation: (token: string) => askDoor<InvitationView>('POST', '/invitation/look', { token }),
  accept: (token: string, password: string) => askDoor<SignInAnswer>('POST', '/invitation', { token, password }),
  claim: (values: { readonly code: string; readonly team: string; readonly name: string; readonly loginName: string; readonly password: string }) => askDoor<SignInAnswer>('POST', '/claim', values),
  /** `proof`: from somebody who is signed in and wants another one. */
  authenticator: (proof?: { readonly password: string; readonly code?: string }) => askDoor<AuthenticatorView>('POST', '/authenticator', proof),
  confirm: (code: string) => askDoor<RecoveryCodesView>('POST', '/authenticator/confirm', { code }),
  recoveryCodes: (password: string, code: string) => askDoor<RecoveryCodesView>('POST', '/recovery-codes', { password, code }),
};
