import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ActionResult, DescribeView, SessionView } from '../../../../packages/platform/src/api.js';
import type { FieldDef, ObjectDef } from '../../../../packages/platform/src/contracts.js';
import { allowedOf, type Allowed } from '../../lib/rights';
import { useTeamMode } from '../../team/store';
import { buttonText, globalAction, textIn } from '../../../../packages/platform/src/page-engine/index.js';
import { useServerBack } from '../../lib/design-changes';
import { messageOf, type Crm } from './client';

/** `gone`: it was deleted, so nobody should ask for it again. */
export interface RecordRef { readonly object: string; readonly id: string; readonly gone?: true }
type Listener = (changed: readonly RecordRef[]) => void;

/** Tells every part of the page which records changed. An id of `*` means any record of the object. */
class Changes {
  readonly #listeners = new Set<Listener>();
  listen(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }
  tell(changed: readonly RecordRef[]): void {
    if (changed.length) for (const listener of [...this.#listeners]) listener(changed);
  }
}

interface CrmScope {
  readonly crm: Crm;
  readonly session: SessionView;
  readonly reloadSession: () => Promise<void>;
  readonly changes: Changes;
  readonly describe: (object: string) => Promise<DescribeView>;
}
const Scope = createContext<CrmScope | null>(null);

function useScope(): CrmScope {
  const scope = useContext(Scope);
  if (!scope) throw new Error('A part of Sales was drawn outside CrmProvider.');
  return scope;
}

export interface CrmProviderProps {
  readonly crm: Crm;
  readonly session: SessionView;
  readonly onReloadSession?: () => Promise<void>;
  readonly children: ReactNode;
}
export function CrmProvider({ crm, session, onReloadSession, children }: CrmProviderProps) {
  const [changes] = useState(() => new Changes());
  // The tables' descriptions are kept until a design changes.
  const described = useMemo(() => new Map<string, Promise<DescribeView>>(), [crm, session.generation]);
  const describe = useCallback((object: string) => {
    let found = described.get(object);
    if (!found) {
      found = crm.describe(object);
      found.catch(() => described.delete(object));
      described.set(object, found);
    }
    return found;
  }, [crm, described]);
  const scope = useMemo<CrmScope>(() => ({ crm, session, changes, describe, reloadSession: onReloadSession ?? (() => Promise.resolve()) }), [crm, session, changes, describe, onReloadSession]);
  return <Scope.Provider value={scope}>{children}</Scope.Provider>;
}

export const useCrm = (): Crm => useScope().crm;
/** For a form that saves: pressed twice it saves once, and the same words in another form, or in this one after it was emptied (`round` went up), are saved again. */
export function useFormCrm(round = 0): Crm {
  const crm = useCrm();
  const [form] = useState(() => crypto.randomUUID());
  return useMemo(() => crm.forForm(`${form}:${round}`), [crm, form, round]);
}
export const useSession = (): SessionView => useScope().session;
/** What the person may do: buttons for the rest are not drawn. */
export function useAllowed(): Allowed {
  const session = useSession();
  const mode = useTeamMode();
  return useMemo(() => allowedOf(session, mode), [session, mode]);
}
export const useReloadSession = (): (() => Promise<void>) => useScope().reloadSession;
export const useTellChanges = (): ((changed: readonly RecordRef[]) => void) => {
  const { changes } = useScope();
  return useCallback((changed) => changes.tell(changed), [changes]);
};
export const useDescriber = (): ((object: string) => Promise<DescribeView>) => useScope().describe;

/** A text of the program as it is in the Builder now. */
export function useText(): (name: string) => string {
  const { labels } = useSession();
  return useCallback((name) => textIn(labels, name), [labels]);
}
/** The name of a standard button, as it is in the Builder: of its action, or under "Texts". */
export function useButtonText(): (button: string, on?: 'record' | 'list') => string {
  const { labels, actionNames } = useSession();
  return useCallback((button, on) => actionNames?.[button] ?? buttonText(labels, button, on) ?? globalAction(button)?.label ?? button, [labels, actionNames]);
}

export const objectNamed = (session: SessionView, name: string): ObjectDef | undefined => session.objects.find((o) => o.name === name);
export function useObject(name: string | null | undefined): ObjectDef | undefined {
  const session = useSession();
  return name ? objectNamed(session, name) : undefined;
}

export interface Loaded<T> {
  readonly data: T | null;
  readonly error: string | null;
  readonly loading: boolean;
  /** Keeps what is on the screen until the new answer is there. */
  readonly reload: () => void;
  readonly set: (data: T) => void;
}

/** Loads when `key` changes. A null key loads nothing. An answer that comes after a newer question is dropped. */
export function useLoad<T>(key: string | null, load: () => Promise<T>): Loaded<T> {
  const [state, setState] = useState<{ readonly key: string | null; readonly data: T | null; readonly error: string | null; readonly busy: boolean }>({ key: null, data: null, error: null, busy: false });
  const latest = useRef(load);
  latest.current = load;
  const turn = useRef(0);
  const run = useCallback((fresh: boolean) => {
    const mine = ++turn.current;
    if (key === null) return;
    setState((s) => ({ key, data: fresh ? null : s.data, error: null, busy: true }));
    latest.current().then(
      (data) => { if (turn.current === mine) setState({ key, data, error: null, busy: false }); },
      (error: unknown) => { if (turn.current === mine) setState((s) => ({ key, data: s.data, error: messageOf(error), busy: false })); },
    );
  }, [key]);
  useEffect(() => {
    run(true);
    return () => void (turn.current += 1);
  }, [run]);
  const reload = useCallback(() => run(false), [run]);
  useServerBack(() => { if (state.error !== null) reload(); });
  const set = useCallback((data: T) => setState((s) => ({ ...s, data, error: null })), []);
  const current = state.key === key;
  return { data: current ? state.data : null, error: current ? state.error : null, loading: key !== null && (!current || state.busy), reload, set };
}

export const useDescribe = (object: string | null | undefined): DescribeView | null => useDescribeLoad(object).data;

/** The same, with why it could not be loaded, for a page that shows nothing without it. */
export function useDescribeLoad(object: string | null | undefined): Pick<Loaded<DescribeView>, 'data' | 'error' | 'reload'> {
  const describe = useDescriber();
  const { data, error, reload } = useLoad(object ?? null, () => describe(object ?? ''));
  useNewDesigns(reload);
  return { data, error, reload };
}

/** Runs `then` when the program was changed in the App Builder. What is on the screen stays until the new answer is there, so an open form keeps what was typed. */
export function useNewDesigns(then: () => void): void {
  const { generation } = useSession();
  const shown = useRef(generation);
  const latest = useRef(then);
  latest.current = then;
  useEffect(() => {
    if (shown.current === generation) return;
    shown.current = generation;
    latest.current();
  }, [generation]);
}
export const fieldNamed = (describe: DescribeView | null | undefined, name: string): FieldDef | undefined => describe?.fields.find((f) => f.name === name);

/** Runs `then` when one of these records changed. `id: '*'` listens to every record of the object; a change told with object `*` is that record's, whatever it is. */
export function useChanges(watch: readonly RecordRef[], then: () => void): void {
  const { changes } = useScope();
  const now = useRef({ watch, then });
  now.current = { watch, then };
  useEffect(() => changes.listen((changed) => {
    const hit = now.current.watch.some((w) => changed.some((c) => (c.object === w.object || c.object === '*') &&(w.id === '*' || c.id === '*' || (c.id === w.id && !c.gone))));
    if (hit) now.current.then();
  }), [changes]);
}
/** Runs `then` when this record was deleted. */
export function useGone({ object, id }: RecordRef, then: (() => void) | undefined): void {
  const { changes } = useScope();
  const latest = useRef(then);
  latest.current = then;
  useEffect(() => changes.listen((changed) => { if (changed.some((c) => c.gone && c.object === object && c.id === id)) latest.current?.(); }), [changes, object, id]);
}

export type ChangedBy = Pick<ActionResult, 'changed'>;
