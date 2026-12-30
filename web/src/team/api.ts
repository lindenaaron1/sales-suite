import type {
  AfterRestoreView, AiKeyRow, ClosedToView, EarlierPerson, GiveResult, LogView, NewInvitation, OfficeView, PersonRow, ProgramRight, RecordRight, RecoveryCodesView, RolesView, RoleView, SessionRow, Sharing, SignInAnswer,
  TurningOnView, TurnsView,
} from '../../../packages/platform/src/team-api.js';
import { withQuery, type Method, type Transport } from '../sales/api/client';

/** GET /team/names. `inTeam`: the person is below the one who asks, so their records belong to "My team". `me`: the one who asks. */
export interface PersonName { readonly id: string; readonly name: string; readonly active: boolean; readonly inTeam?: boolean; readonly me?: boolean }
export type PersonValues = Pick<PersonRow, 'firstName' | 'lastName' | 'loginName' | 'email' | 'title' | 'phone' | 'role' | 'managerId' | 'apps'>;
export interface LogFilter { readonly before?: string | null; readonly who?: string | null; readonly what?: string | null; readonly limit?: number }

const seg = encodeURIComponent;

/** One network of the main computer, as the page of the office shows it. */
export type OfficeNetwork = NonNullable<OfficeView['otherNetworks']>[number];

/** One's own password again, and a code of one's app, for what the server wants them for. */
export interface Proof { readonly password?: string; readonly code?: string }

/** The server's answers about the team, one function each. */
export function createTeamApi(send: Transport) {
  const call = async <T>(method: Method, path: string, body?: unknown): Promise<T> => (await send({ method, path: `/team${path}`, ...(body !== undefined && { body }) })).data as T;
  const person = (id: string): string => `/people/${seg(id)}`;
  return {
    names: () => call<readonly PersonName[]>('GET', '/names'),
    people: () => call<readonly PersonRow[]>('GET', '/people'),
    add: (values: PersonValues, proof?: Proof) => call<NewInvitation>('POST', '/people', { ...values, ...proof }),
    change: (id: string, values: Partial<PersonValues>, proof?: Proof) => call<PersonRow>('PATCH', person(id), { ...values, ...proof }),
    invite: (id: string, proof?: Proof) => call<NewInvitation>('POST', `${person(id)}/invite`, { ...proof }),
    /** Whoever has the invitation can't use it any more. */
    takeBack: (id: string) => call<PersonRow>('DELETE', `${person(id)}/invite`),
    reset: (id: string, what: 'password' | 'authenticator', proof?: Proof) => call<NewInvitation>('POST', `${person(id)}/reset`, { what, ...proof }),
    /** What of this person's records the other can't open, for the question before they are given to them. */
    closedTo: (id: string, to: string) => call<ClosedToView>('GET', `${person(id)}/closed-to/${seg(to)}`),
    off: (id: string, giveTo: string | null) => call<PersonRow>('POST', `${person(id)}/off`, { giveTo }),
    on: (id: string, proof?: Proof) => call<PersonRow>('POST', `${person(id)}/on`, { ...proof }),

    /** Without an id: one's own. */
    sessions: (id?: string) => call<readonly SessionRow[]>('GET', id === undefined ? '/sessions' : `${person(id)}/sessions`),
    endSession: (id: string) => call<unknown>('DELETE', `/sessions/${seg(id)}`),
    /** `keysEnded`: how many keys of the person's AI programs ended with them. */
    endOtherSessions: () => call<{ readonly keysEnded?: number } | null>('DELETE', '/sessions'),

    roles: () => call<RolesView>('GET', '/roles'),
    saveRole: (id: string, rights: { readonly objects: Readonly<Record<string, Readonly<Record<RecordRight, boolean>>>>; readonly program: Readonly<Record<ProgramRight, boolean>> }, proof?: Proof) => call<RoleView>('PUT', `/roles/${seg(id)}`, { ...rights, ...proof }),
    share: (object: string, sharing: Sharing, proof?: Proof) => call<RolesView>('PUT', `/sharing/${seg(object)}`, { sharing, ...proof }),

    give: (object: string, ids: readonly string[], to: string) => call<GiveResult>('POST', '/give', { object, ids, to }),
    giveInTurn: (object: string, ids: readonly string[]) => call<GiveResult>('POST', '/give-in-turn', { object, ids }),
    turns: (object: string) => call<TurnsView>('GET', `/turns/${seg(object)}`),
    saveTurns: (object: string, turns: Pick<TurnsView, 'people' | 'newOnes'>) => call<TurnsView>('PUT', `/turns/${seg(object)}`, turns),

    /** Null when no backup was restored, or an admin has looked at the people since. */
    afterRestore: () => call<AfterRestoreView | null>('GET', '/after-restore'),
    lookedAtPeople: (off: readonly string[], proof?: Proof) => call<{ readonly switchedOff: number }>('POST', '/after-restore/seen', { off, ...proof }),

    log: ({ before, who, what, limit }: LogFilter) => call<LogView>('GET', withQuery('/log', { before, who, what, limit })),

    aiKeys: (all = false) => call<readonly AiKeyRow[]>('GET', all ? '/ai-keys?all=1' : '/ai-keys'),
    newAiKey: (label: string, proof?: Proof) => call<{ readonly key: string; readonly row: AiKeyRow }>('POST', '/ai-keys', { label, ...proof }),
    cancelAiKey: (id: string) => call<unknown>('DELETE', `/ai-keys/${seg(id)}`),

    office: () => call<OfficeView>('GET', '/office'),
    /** The people of a team that was turned off. */
    earlier: () => call<readonly EarlierPerson[]>('GET', '/office/earlier'),
    /** Turning team mode on takes these three, one after the other. `again`: who of the people before may sign in again. `start`: what the first one answered; the other two send it back, so that they belong to the same window. */
    turnOn: (values: { readonly team: string; readonly name: string; readonly loginName: string; readonly password: string; readonly again: readonly string[] }) => call<TurningOnView>('POST', '/office/on', values),
    confirmOn: (code: string, start: string) => call<RecoveryCodesView>('POST', '/office/on/confirm', { code, start }),
    finishOn: (start: string) => call<SignInAnswer>('POST', '/office/on/finish', { start }),
    turnOff: (password: string, code: string) => call<unknown>('POST', '/office/off', { password, code }),
    keepAwake: (keepAwake: boolean) => call<OfficeView>('PUT', '/office', { keepAwake }),
    connection: () => call<{ readonly text: string }>('GET', '/office/connection'),
    /**
     * These three are answered at the main computer itself only. "This is the main computer now", after the data came in a backup;
     * with `same`, "This is still the main computer". `networks`: the ones the question named. The answer makes them networks of
     * the office, and no other one.
     */
    mainComputerHere: (same = false, networks: readonly OfficeNetwork[] = []) => call<OfficeView>('POST', '/office/here', { ...(same && { same: true }), ...(networks.length > 0 && { networks }) }),
    /** "This is our office network", for one network as the page showed it. Without one: the network the main computer is in, when only one waits. */
    officeNetwork: (network?: OfficeNetwork) => call<OfficeView>('POST', '/office/network', network ? { card: network.card, address: network.address, range: network.range } : {}),
    /** A new certificate and a new id of the team: everybody leaves, joins again with a new text and signs in again. */
    newConnection: (password: string, code: string) => call<OfficeView>('POST', '/office/new-connection', { password, code }),
    saveBackup: (backup: { readonly folder: string | null; readonly hour: number; readonly keep: number }) => call<OfficeView>('PUT', '/backup', backup),
    backUpNow: () => call<OfficeView>('POST', '/backup/now', {}),
  };
}
export type TeamApi = ReturnType<typeof createTeamApi>;
