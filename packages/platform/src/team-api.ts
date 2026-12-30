/**
 * What the screens and the server say to each other about a team: who is signed in, who may do what, and who has which
 * records. Paths are under `/api/crm` unless a line says otherwise. Errors are `ApiError`s; 401 means "sign in first".
 */

// ---------------------------------------------------------------- modes

/**
 * `solo`: one person on this computer, no sign-in, reachable from this computer only. `office`: an installed program
 * that holds the data for an office. `server`: the same on a server, opened in a browser.
 */
export type TeamMode = 'solo' | 'office' | 'server';

/** GET /api/team/state, the only answer about the team that somebody who is not signed in gets. */
export interface TeamState {
  readonly mode: TeamMode;
  /** `claim`: a new server without an admin. `sign-in`: nobody is signed in here. `second-step`: the password was right. `set-up`: the authenticator app has to be set up first. */
  readonly step: 'in' | 'claim' | 'sign-in' | 'second-step' | 'set-up';
  /** The team's name, as the admin gave it. Null where nobody has joined yet. */
  readonly team: string | null;
  /** Only for an admin who is signed in, after a backup was restored: the page shows GET /team/after-restore before anything else. */
  readonly afterRestore?: true;
}

// ---------------------------------------------------------------- signing in (`/api/team`, open to somebody who is not signed in)

/** POST /api/team/sign-in { loginName, password } -> SignInAnswer. The same words for a name that is unknown, a wrong password and a person who is switched off. */
/** POST /api/team/second-step { code } -> SignInAnswer. `code`: six figures of the app, or a recovery code. */
/** POST /api/team/sign-out -> { ok }. PUT /api/team/password { old, next } -> { ok, keysEnded }: ends the person's other sessions and the keys of their AI programs. */
export interface SignInAnswer {
  readonly step: TeamState['step'];
  /** Never in an answer that worked: see `WaitAnswer`. */
  readonly waitSeconds?: number;
}

/**
 * 429 after too many wrong tries, here and wherever something is typed to get in. `message` says what was wrong too often and when
 * the next try is looked at; `waitSeconds` and the header `Retry-After` say it in seconds. A wait is half an hour at most and ends by itself.
 * At a browser that a person has signed in with before, nothing counts but what was typed at that browser.
 */
export interface WaitAnswer {
  readonly message: string;
  readonly waitSeconds: number;
}

/**
 * What a session that was left open must not do by itself asks for the person's password again, as `password` in the body, and for
 * a code of their app as `code`. A code counts as fresh for five minutes, in the session it was typed in. For a new AI key, adding or
 * inviting an admin, switching one on, giving somebody the role Admin and a reset of somebody else, the password is asked every time
 * and the code unless one is fresh. For adding, inviting or switching on anybody else, another role or manager for somebody, what a role may do,
 * the sharing of an object and the look at the people after a restore, nothing is asked while a code is fresh, and both after that.
 * Turning the team off always takes both. Without them the answer is 400 with `errors: [{ field: 'password' | 'code', code: 'NEEDED', message }]`,
 * one entry for each thing that is missing, and the page asks for all that is named and sends the request again.
 */
export type ProofField = 'password' | 'code';

/**
 * POST /api/team/invitation/look { token } -> InvitationView; 404 for one that is used, too old or taken back: the same words for all.
 * The token is sent in the body, never in an address. In a link it stands behind `#`, which no server is sent.
 */
export interface InvitationView {
  readonly team: string;
  readonly name: string;
  readonly loginName: string;
  /** `join`: a new person. `password`: their password was reset. `authenticator`: only their second step was reset. */
  readonly what: 'join' | 'password' | 'authenticator';
  readonly expiresAt: string;
}
/** POST /api/team/invitation { token, password } -> SignInAnswer with `set-up`. POST /api/team/claim { code, team, name, loginName, password } -> the same, for the first admin of a new server. */

/**
 * POST /api/team/authenticator -> AuthenticatorView: a new secret for the person who is half signed in. It is shown once and counts from the first right code.
 * Somebody who is signed in and wants a new one sends { password, code } with a code of the present one. In the 15 minutes after a
 * sign-in with a recovery code, { password } is enough: whoever lost their phone has no present code.
 */
export interface AuthenticatorView {
  /** `otpauth://…`, which the page draws as a picture itself. */
  readonly address: string;
  /** The same for typing in. */
  readonly secret: string;
}
/**
 * POST /api/team/authenticator/confirm { code } -> RecoveryCodesView. The new authenticator counts from here: the person's other sessions
 * and the keys of their AI programs end. POST /api/team/recovery-codes { password, code } -> RecoveryCodesView: new ones, for the
 * password and a code of the app; the old ones stop.
 */
export interface RecoveryCodesView {
  readonly codes: readonly string[];
  /** How many keys of AI programs ended with a new authenticator. */
  readonly keysEnded?: number;
}

/**
 * GET /team/sessions -> SessionRow[] of the person. GET /team/people/:id/sessions for an admin. DELETE /team/sessions/:id.
 * DELETE /team/sessions -> { ended, keysEnded }: all but this one, and the keys of the person's AI programs; { keys: false } in the body keeps the keys.
 */
export interface SessionRow {
  readonly id: string;
  /** Such as "Chrome on Windows" or "The Sales Suite program on RECEPTION". */
  readonly device: string;
  readonly address: string;
  readonly startedAt: string;
  readonly lastSeenAt: string;
  readonly current: boolean;
}

// ---------------------------------------------------------------- people (for admins, `/team`)

export type PersonState = 'invited' | 'active' | 'off';

/** GET /team/people -> PersonRow[]. Everybody who is signed in gets GET /team/names: { id, name, active, inTeam, me? }[] of the people they may pick as an owner; `me` stands at the one who asks. */
export interface PersonRow {
  /** The id of their User record. */
  readonly id: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly loginName: string;
  readonly email: string;
  readonly title: string;
  readonly phone: string;
  /** The id of a role. */
  readonly role: string;
  /** The person whose team they are in. */
  readonly managerId: string | null;
  /** The names of the apps they can open: `Sales`, `App_Builder` and those people made. Null: every one. */
  readonly apps: readonly string[] | null;
  readonly state: PersonState;
  readonly hasAuthenticator: boolean;
  readonly lastSeenAt: string | null;
  /** Of the invitation that is open. */
  readonly invitedUntil: string | null;
  /** How many records they own, for the question at "Deactivate". */
  readonly records?: number;
}

/**
 * POST /team/people { firstName, lastName, loginName, email, title, phone, role, managerId, apps } -> NewInvitation
 * PATCH /team/people/:id (any of them) -> PersonRow
 * POST /team/people/:id/invite -> NewInvitation (a new one; the old one stops)
 * DELETE /team/people/:id/invite -> PersonRow (takes back the invitation that is open; 409 when there is none)
 * POST /team/people/:id/reset { what: 'password' | 'authenticator', password, code? } -> NewInvitation; ends their sessions and AI keys
 * GET /team/people/:id/closed-to/:to -> ClosedToView, for the question before the records of one go to the other
 * POST /team/people/:id/off { giveTo: id | null } -> PersonRow; ends sessions and AI keys at once. POST /team/people/:id/on -> PersonRow
 * The last admin who can sign in can't be switched off or lose the role (409).
 * Where the person is or becomes an admin, adding, the role, the invitation and switching on take { password, code? } too: see `ProofField`.
 * The other admins find a notice of every new admin behind the bell.
 */
/**
 * What of one person's records another can't open: they would belong to somebody who doesn't see them. And what of their
 * private things the other would read for the first time.
 */
export interface ClosedToView {
  readonly records: number;
  /** The sentence for the window, such as "Ben can't open opportunities: 14 records will belong to somebody who can't see them."; null when there are none. */
  readonly said: string | null;
  /**
   * The private events and notes of the first, and their notes on no record, which the second can't read now and can read
   * once they are theirs. None for an admin, who reads them already.
   */
  readonly privateOnes: number;
  /** The sentence for the window, such as "3 private events and notes go to Ben, who can then read them."; null when there are none. */
  readonly saidOfPrivate: string | null;
}

export interface NewInvitation {
  readonly person: PersonRow;
  /** Shown once. On a server an address to open; in an office a text for "Join a team". */
  readonly text: string;
  readonly expiresAt: string;
}

// ---------------------------------------------------------------- roles and sharing (for admins)

export const RECORD_RIGHTS = ['see', 'create', 'edit', 'delete', 'import', 'export'] as const;
export type RecordRight = (typeof RECORD_RIGHTS)[number];

/** Rights that belong to no object. `transfer`: gives records of others in reach to somebody else. `admin` is every right and is held by the role Admin only. */
export const PROGRAM_RIGHTS = ['builder', 'reports', 'transfer'] as const;
export type ProgramRight = (typeof PROGRAM_RIGHTS)[number];

/** GET /team/roles -> RolesView. PUT /team/roles/:id { objects, program } -> RoleView; the role Admin can't be changed (409). */
export interface RoleView {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly admin: boolean;
  /** By object; an object that is not in it follows `others`. */
  readonly objects: Readonly<Record<string, Readonly<Record<RecordRight, boolean>>>>;
  readonly others: Readonly<Record<RecordRight, boolean>>;
  readonly program: Readonly<Record<ProgramRight, boolean>>;
}

/**
 * Who sees whose records, on top of what the role allows. `private`: the owner, the managers above them and admins.
 * `read`: everybody reads, only those edit. `edit`: everybody reads and edits; deleting stays with the owner, their
 * managers and admins.
 */
export type Sharing = 'private' | 'read' | 'edit';

export interface RolesView {
  readonly roles: readonly RoleView[];
  /** `follows`: the object has no owner of its own and goes by the records it belongs to, so it has no sharing setting. */
  readonly objects: readonly { readonly name: string; readonly label: string; readonly icon: string; readonly sharing: Sharing | null; readonly follows: readonly string[] }[];
}
/** PUT /team/sharing/:object { sharing } -> RolesView */

// ---------------------------------------------------------------- giving records to somebody

/** POST /team/give { object, ids, to } -> GiveResult, at most 1,000 at a time. Records that the person may not give away are left as they are and counted. */
/** POST /team/give-in-turn { object, ids } -> GiveResult: the next in the list gets the next record. */
export interface GiveResult {
  readonly given: number;
  readonly refused: number;
  readonly by: readonly { readonly id: string; readonly name: string; readonly records: number }[];
}
/** GET, PUT /team/turns/:object -> TurnsView: who is in the list, in what order, and whether new records without a chosen owner go to the next one by themselves. */
export interface TurnsView {
  readonly people: readonly string[];
  readonly newOnes: boolean;
  readonly next: string | null;
}

// ---------------------------------------------------------------- history (for admins)

/**
 * GET /team/log?before=&who=&what=&limit= -> LogView. No page changes or deletes a line. Lines about refused sign-ins (`sign-in-refused`)
 * go by themselves after 180 days, and of very many in one hour only the first are written; every other line stays.
 */
export interface LogView {
  readonly lines: readonly LogLineView[];
  readonly more: boolean;
}
export interface LogLineView {
  readonly id: string;
  readonly at: string;
  /** Null for a try with an unknown name. */
  readonly who: { readonly id: string; readonly name: string } | null;
  readonly through: 'AI' | null;
  /** Such as `sign-in`, `sign-in-refused`, `person-added`, `role-changed`, `export`, `records-given`, `team-on`. */
  readonly what: string;
  /** One plain sentence. */
  readonly text: string;
  readonly address: string | null;
}

// ---------------------------------------------------------------- after a restore

/**
 * A backup brings back the people as they were on its day: everybody has the password, the authenticator and the role of then, and
 * whoever was switched off since is on again. So after a restore the sign-in is closed to everybody but an admin until an admin has
 * looked at who can sign in. In an office that admin signs in at the main computer itself. On a server it is the one named with
 * `restore <file.zip> --admin=<sign-in name>`, which a backup with more than one admin can't be restored without, or else the only
 * admin there is. Everybody else gets 403 with a sentence, after their password and code.
 * GET /team/after-restore (admin) -> AfterRestoreView, or null when there is nothing to look at. The page shows it right after the
 * sign-in while `TeamState.afterRestore` is true: "These 6 people can sign in again. Anybody to switch off?"
 * POST /team/after-restore/seen { off: ids } (admin) -> { ok, switchedOff }: switches those off, opens the sign-in to everybody else,
 * and writes a line in the history. 409 when there is nothing to look at, 400 when `off` is anything but a list of ids. It asks for
 * the password and a code like a change of the sharing does.
 */
export interface AfterRestoreView {
  readonly backupMadeAt: string;
  readonly restoredAt: string;
  /** Everybody who can sign in again, or could with a new invitation. Whoever asks is among them. */
  readonly people: readonly PersonRow[];
}

// ---------------------------------------------------------------- AI keys

/** GET /api/this-computer: how an AI program on the computer the person sits at connects. On a computer that joined a team its own small program answers, with its own paths. */
export interface ThisComputerView {
  /** Null when this program does not know its own paths. */
  readonly ai: { readonly node: string; readonly script: string } | null;
  /** On a computer that joined a team, with the name of the main computer. */
  readonly joined?: boolean;
  readonly mainName?: string;
}

/**
 * GET /team/ai-keys (own; `?all=1` for an admin) -> AiKeyRow[]; POST /team/ai-keys { label, password, code? } -> { key, row }, the key is
 * shown once, and its person finds a notice behind the bell; DELETE /team/ai-keys/:id. In `solo` there are none. A new password, a new
 * authenticator, "sign out everywhere", a reset and switching off end a person's keys.
 */
export interface AiKeyRow {
  readonly id: string;
  readonly label: string;
  readonly person: { readonly id: string; readonly name: string };
  readonly madeAt: string;
  readonly lastUsedAt: string | null;
  readonly lastClient: string | null;
}

// ---------------------------------------------------------------- the office

/**
 * Turning team mode on, in the installed program of one person, takes three requests. Until the last one nothing changes: the
 * program stays the one person's, and whoever leaves in the middle has lost nothing. It needs an authenticator app on a phone.
 * 1. POST /team/office/on { team, name, loginName, password, again } -> TurningOnView: the secret for the app of the first admin, and
 *    `start`, which the page sends back with the next two requests. `again`: the ids of people from a team before who may sign in
 *    again; everybody else of GET /team/office/earlier is switched off.
 * 2. POST /team/office/on/confirm { code, start } -> RecoveryCodesView: the first code of the app is right. The page shows the codes.
 * 3. POST /team/office/on/finish { start } -> SignInAnswer with `in`: now the team is on, and whoever did it is signed in as its first admin.
 * A start that is not finished within 15 minutes is forgotten, and so is one with ten wrong codes. Only the last start counts: with
 * the `start` of an earlier one, or without one, steps 2 and 3 answer 409, so a second window can't finish what the first one began.
 * POST /team/office/off { password, code } -> { ok }.
 */
export interface TurningOnView extends AuthenticatorView {
  /** Names this start. Sent back with the two requests that follow. */
  readonly start: string;
}
export interface EarlierPerson {
  readonly id: string;
  readonly name: string;
  readonly loginName: string;
  /** The label of their role. */
  readonly role: string;
  /** An admin sees and changes everything: the page leaves them unticked. */
  readonly admin: boolean;
  /** `invited`: they never finished joining, and need a new invitation. */
  readonly state: 'active' | 'invited';
}
/**
 * GET /team/office/earlier (in `solo` the owner) -> EarlierPerson[]: the people a team that was turned off left behind, who still have
 * their passwords and authenticators. Empty in a program that never had a team, and in a team.
 * GET /team/office (admin; in `solo` the owner) -> OfficeView.
 */
export interface OfficeView {
  readonly mode: TeamMode;
  /** Only in an installed program. */
  readonly canTurnOn: boolean;
  readonly computerName: string;
  /** Whether other computers can reach it now; otherwise one plain sentence says what is missing. */
  readonly reachable: boolean;
  readonly problem: string | null;
  readonly keepAwake: boolean;
  readonly backup: BackupSettings;
  /** The computers somebody of the team has signed in at and worked through the door. */
  readonly computers: readonly { readonly name: string; readonly address: string; readonly lastSeenAt: string }[];
  /**
   * What an admin has to say at the main computer itself before the door opens. `main-computer`: the data came from another
   * computer, in a backup or in a copy of its folder (POST /team/office/here). `same-computer`: what this computer remembered
   * about its office is lost while its certificate is there, or the computer can't be told from a copy of itself; the admin
   * says whether it is still the main computer it always was (POST /team/office/here { same: true }) or a new one
   * (POST /team/office/here). `network`: the computer is in a network that nobody has called the office yet
   * (POST /team/office/network). `problem` holds the sentence for it.
   */
  readonly waits?: 'main-computer' | 'same-computer' | 'network' | null;
  /**
   * The computer is in a network that nobody has called the office, so an admin can say at the main computer "This is our
   * office network" (POST /team/office/network). Also true while the door is open in another network that is the office.
   */
  readonly otherNetwork?: boolean;
  /**
   * Each of these networks, to ask about one at a time: the name of the network card, the range of addresses, and this
   * computer's address there. While `waits` is `main-computer` or `same-computer`: the networks that the answer can take
   * as networks of the office with it. The question names them, and the answer sends the ones it named.
   */
  readonly otherNetworks?: readonly { readonly card: string; readonly range: string; readonly address: string }[];
  /** True when this answer was given to the main computer itself. Only there an admin changes whom the door lets in and where the backups go; a page at another computer says so instead of offering it. */
  readonly atMainComputer?: boolean;
  /** The network is being looked at right now: the page asks once more in a moment. */
  readonly looking?: boolean;
  /** What the computer's own firewall will ask when the others are let in for the first time, and what to answer. Shown before a team is turned on and until somebody has come through. */
  readonly firewallHint?: string | null;
}
/**
 * PUT /team/office { keepAwake } -> OfficeView. GET /team/office/connection -> { text }: what another computer of somebody who already has a sign-in pastes at "Join a team".
 * Only at the main computer itself, never through the door for the other computers:
 * POST /team/office/here { networks? } -> OfficeView: "This is the main computer now", after the data came in a backup. Everybody joins again with a new text.
 * POST /team/office/here { same: true, networks? } -> OfficeView: "This is still the main computer", while `waits` is `same-computer`. The certificate stays, nobody joins again.
 * `networks`: those of `otherNetworks` that the question named, each as { card, address, range }. They are networks of the office from then on.
 * No other network is taken, and without `networks` none: then `waits` is `network` afterwards.
 * POST /team/office/network { card, address, range } -> OfficeView: "This is our office network", for one network of `otherNetworks`, as it was shown.
 * A yes counts for one network: 409 when what was sent fits more than one, as nothing does when two wait.
 * POST /team/office/new-connection { password, code } -> OfficeView: a new certificate and a new id of the team, for when a backup was lost
 * or a joined computer was stolen. Nobody who joined before gets in until they have left the team and joined again with a new text,
 * and every session but the admin's own ends.
 */

/** PUT /team/backup { folder, hour, keep } -> OfficeView. POST /team/backup/now -> OfficeView. In the installed program the window asks for the folder and does the restore. */
export interface BackupSettings {
  readonly folder: string | null;
  readonly hour: number;
  /** How many daily files stay. */
  readonly keep: number;
  readonly last: { readonly at: string; readonly file: string | null; readonly bytes: number | null; readonly problem: string | null } | null;
}
