/** 401: nobody is signed in here, or not far enough. The pages show the sign-in when they get it, so nothing else may answer with it. */
export class SignInFirst extends Error {
  override readonly name = 'SignInFirst';

  constructor(message = 'Sign in first.') {
    super(message);
  }
}

/** How long a wait still is, as people say it: "30 seconds", "4 minutes". */
export function inWords(seconds: number): string {
  if (seconds <= 90) return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
  return `${Math.ceil(seconds / 60)} minutes`;
}

/** 429: too many wrong tries. The answer says what there was too much of and when the next try is looked at. */
export class WaitFirst extends Error {
  override readonly name = 'WaitFirst';

  /** `why`: one sentence on what was wrong too often. `more`: what helps besides waiting. */
  constructor(readonly waitSeconds: number, why = 'Too many tries were not right.', more = '') {
    super(`${why} Try again in ${inWords(waitSeconds)}.${more && ` ${more}`}`);
  }
}

/** The same words for a name nobody has, a wrong password, a person who is switched off and one who has not joined yet. */
export const NOT_RIGHT = 'The name or the password isn\'t right.';
export const CODE_NOT_RIGHT = 'This code isn\'t right. If this keeps happening, check that the time on your phone and on the main computer is right.';
export const PASSWORD_NOT_RIGHT = 'The password isn\'t right.';
/** For an invitation that never was, was used, is too old or was taken back. */
export const NO_INVITATION = 'This invitation can\'t be used. It was used already, is too old, or was replaced by a newer one. Ask an admin for a new one.';
export const ONLY_ADMINS = 'Only an admin can do this.';
export const NO_TEAM = 'This program has no team. One person uses it without signing in.';

/** What was wrong too often, for each kind of count. None of these tells whether a name is somebody's. */
export const TOO_OFTEN = {
  device: 'The password was wrong too often at this browser.',
  nameHere: 'The password was wrong too often.',
  name: 'Too many sign-ins with this name were refused, here or elsewhere.',
  address: 'Too many sign-ins from this network were refused.',
  codes: 'Too many codes were not right.',
  password: 'The present password was wrong too often.',
  tokens: 'Too many invitations or codes from this network were not right.',
  invitation: 'The password was wrong too often for this invitation.',
  key: 'This key is not known, and it was tried too often.',
} as const;
/** For the wait that tries from elsewhere can cause. */
export const NO_WAIT_AT_OWN = 'At a browser that you have signed in with before there is no wait.';
export const MAKE_A_KEY = 'Or make a new key in Sales Suite under Settings, AI connection.';

export const PASSWORD_NEEDED = 'Type your password to do this.';
export const CODE_NEEDED = 'Type a code from your authenticator app too.';
const BOTH_NEEDED = 'Type your password and a code from your authenticator app to do this.';
/** What is said for each thing that is missing. */
export const NEEDED: Readonly<Record<'password' | 'code', string>> = { password: PASSWORD_NEEDED, code: CODE_NEEDED };

/**
 * 400 for what an open session alone must not do: the person's password is asked again, and a code when the last one that was typed
 * in this session is a while ago. `missing` names all that has to be typed, so that the page can ask for it once and send the request again.
 */
export class ProveFirst extends Error {
  override readonly name = 'ProveFirst';

  constructor(readonly missing: readonly ('password' | 'code')[]) {
    super(missing.length > 1 ? BOTH_NEEDED : NEEDED[missing[0] ?? 'password']);
  }
}
