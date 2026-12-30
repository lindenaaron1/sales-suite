import { CrmError, fromForm, withQuery, type Method, type Transport } from '../../sales/api/client';
import type { Design, DesignKind, DesignProblem, DesignRef, DesignSave, DesignSaved, DesignVersion, HistoryView, JsonObject, PageAnalysis, PageBody } from '../engine';

export { CrmError, messageOf, type Transport } from '../../sales/api/client';

/** A design that uses another one. The server may add its label and the places in it. */
export interface DesignUse extends DesignRef {
  readonly label?: string;
  readonly places?: readonly string[];
  /** A field that is deleted leaves this design, so this use stops nobody. */
  readonly letsGo?: boolean;
  /** The designs that change when it is taken out here. */
  readonly takeOut?: readonly DesignRef[];
  /** Why it can't be taken out here with a button. */
  readonly stays?: string;
}

/** `GET /builder/bin` */
export interface BinEntry extends DesignRef {
  readonly id: string;
  readonly label: string;
  readonly deletedAt: string;
  readonly deletedBy: string;
  /** When it is erased by itself; null: never. */
  readonly expiresAt: string | null;
  /** An AI program deleted it, so only a person erases it. */
  readonly throughAi?: boolean;
  /** For an app: how many other designs were deleted with it. */
  readonly withIt?: number;
}

export interface HistoryQuery {
  readonly kind?: DesignKind | null;
  readonly name?: string | null;
  readonly by?: string | null;
  /** Days, `YYYY-MM-DD`. */
  readonly from?: string | null;
  readonly to?: string | null;
  readonly before?: string | null;
}
export type HistoryEntry = HistoryView['entries'][number];

/** The person has read that values are lost with this change, and wants it anyway. */
export interface Confirmed { readonly confirmDataLoss?: boolean }

/** What the server says about values that would be lost or cut, when it asks before it makes a change; null for any other answer. */
export const lossFrom = (error: unknown): string | null =>
  (error instanceof CrmError && error.errors[0]?.code === 'NEEDS_CONFIRMATION' ? error.message : null);

/** Who gets a page: everyone (no app), an app, or a role in an app. */
export interface PageAssignment {
  readonly app: string | null;
  readonly role: string | null;
  /** Takes the page away from there again. */
  readonly remove?: boolean;
}
/** `version: null` switches the design off. */
export interface ActivateRequest extends Confirmed {
  readonly version: number | null;
  readonly assignment?: readonly PageAssignment[];
}

/** One design as the Builder opens it. */
export type OpenDesign<B = JsonObject> = Design<B> & {
  /** Parts that can't be changed in a design that can: `decisions[name=Is_open].rules`. */
  readonly lockedParts?: readonly { readonly path: string; readonly reason: string }[];
};

/** `POST /builder/pages/analyze` */
export type PageCheck = PageAnalysis & {
  readonly problems: readonly DesignProblem[];
};

const seg = encodeURIComponent;
const at = ({ kind, name }: DesignRef, then = ''): string => `/builder/designs/${kind}/${seg(name)}${then}`;

/** What this page is deleting or has just deleted. It is left in a moment, however slow the computer is, so nothing of it is read again. */
const deleted = new Set<string>();
export const isDeletedHere = (ref: DesignRef): boolean => deleted.has(at(ref));
const DELETED_MS = 10_000;

function callsOf(send: Transport, onGeneration: (generation: number) => void = () => undefined) {
  const call = async <T>(method: Method, path: string, body?: unknown): Promise<T> => {
    const { data, generation } = await send({ method, path, ...(body !== undefined && { body }) });
    if (generation !== null) onGeneration(generation);
    return data as T;
  };
  return {
    /** For routes of one part only (`/builder/flows/debug`, `/data/imports`). */
    call,
    designs: <B = JsonObject>(kind: DesignKind, object?: string | null) => call<readonly Design<B>[]>('GET', withQuery('/builder/designs', { kind, object })),
    design: <B = JsonObject>(ref: DesignRef, version?: number | null) => call<OpenDesign<B>>('GET', withQuery(at(ref), { version })),
    create: (save: DesignSave) => call<DesignSaved>('POST', '/builder/designs', save),
    save: (save: DesignSave & Confirmed) => call<DesignSaved>('PUT', at(save), save),
    activate: (ref: DesignRef, request: ActivateRequest) => call<Design>('POST', at(ref, '/activate'), request),
    clone: (ref: DesignRef, to: { readonly name: string; readonly label: string }) => call<Design>('POST', at(ref, '/clone'), to),
    rename: (ref: DesignRef, to: { readonly name?: string; readonly label?: string }) => call<Design>('POST', at(ref, '/rename'), to),
    restore: (ref: DesignRef, version: number, confirmed: Confirmed = {}) => call<Design>('POST', at(ref, '/restore'), { version, ...confirmed }),
    remove: async (ref: DesignRef) => {
      deleted.add(at(ref));
      try {
        await call<void>('DELETE', at(ref));
        setTimeout(() => deleted.delete(at(ref)), DELETED_MS);
      } catch (error) {
        deleted.delete(at(ref));
        throw error;
      }
    },
    versions: (ref: DesignRef) => call<readonly Omit<DesignVersion, 'body'>[]>('GET', at(ref, '/versions')),
    /** `value`: only the designs that name this value of the picklist. */
    uses: (ref: DesignRef, value?: string) => call<readonly DesignUse[]>('GET', withQuery('/builder/uses', { kind: ref.kind, name: ref.name, ...(value !== undefined && { value }) })),
    takeOut: ({ kind, name }: DesignRef, from: readonly DesignRef[], confirmed: Confirmed = {}) => call<{ readonly ok: true }>('POST', '/builder/uses/take-out', { target: { kind, name }, from, ...confirmed }),
    history: (query: HistoryQuery = {}) => call<HistoryView>('GET', withQuery('/builder/history', { ...query })),
    historyRestore: (id: string, confirmed: Confirmed = {}) => call<Design>('POST', `/builder/history/${seg(id)}/restore`, confirmed),
    bin: () => call<readonly BinEntry[]>('GET', '/builder/bin'),
    binRestore: (id: string, confirmed: Confirmed = {}) => call<Design>('POST', `/builder/bin/${seg(id)}/restore`, confirmed),
    binErase: (id: string) => call<void>('POST', `/builder/bin/${seg(id)}/erase`, {}),
    /** What the server says about a page before it is saved. */
    analyzePage: (page: PageBody) => call<PageCheck>('POST', '/builder/pages/analyze', page),
  };
}
export interface BuilderApi extends ReturnType<typeof callsOf> {
  /** The same calls, each marked as coming from this one form. */
  readonly forForm: (id: string) => BuilderApi;
}
/** Every `/builder` route that all parts of the App Builder share. */
export const createBuilderApi = (send: Transport, onGeneration?: (generation: number) => void): BuilderApi => ({
  ...callsOf(send, onGeneration),
  forForm: (id) => createBuilderApi(fromForm(send, id), onGeneration),
});
