import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { Crm } from '../../sales/api/client';
import { useLoad, useSession, type Loaded } from '../../sales/api/context';
import { useDesignChanges } from '../../lib/design-changes';
import { formatDateTime, useArea } from '../../ui';
import type { BuilderApi } from '../api/client';
import type { Design, DesignKind, JsonObject } from '../engine';

export { useCrm, useDescribe, useDescribeLoad, useLoad, useReloadSession, useSession, type Loaded } from '../../sales/api/context';

interface BuilderScope {
  readonly api: BuilderApi;
  /** User id to name. */
  readonly people: ReadonlyMap<string, string>;
}
const Context = createContext<BuilderScope | null>(null);

function useScope(): BuilderScope {
  const scope = useContext(Context);
  if (!scope) throw new Error('A part of the App Builder was drawn outside BuilderApp.');
  return scope;
}

export interface BuilderProviderProps {
  readonly api: BuilderApi;
  readonly crm: Crm;
  readonly children: ReactNode;
}
export function BuilderProvider({ api, crm, children }: BuilderProviderProps) {
  const users = useLoad('people', () => crm.query({ object: 'User', fields: ['Id', 'Name'], limit: 200 })).data;
  const people = useMemo(() => new Map((users?.records ?? []).map((r) => [r.id, String(r.values['Name'] ?? '')])), [users]);
  const scope = useMemo(() => ({ api, people }), [api, people]);
  return <Context.Provider value={scope}>{children}</Context.Provider>;
}

export const useApi = (): BuilderApi => useScope().api;
/** For a window that saves: pressed twice it saves once, and the same words in another window are saved again. */
export function useFormApi(): BuilderApi {
  const api = useApi();
  const [form] = useState(() => crypto.randomUUID());
  return useMemo(() => api.forForm(form), [api, form]);
}

/** The name of who changed something. Some answers hold the id, others the name. The build's own designs have nobody's. */
export function usePersonName(): (idOrName: string) => string {
  const { people } = useScope();
  const { user } = useSession();
  return useCallback((id) => people.get(id) || (id === user.id ? user.name : /^[A-Za-z0-9]{15,18}$/.test(id) ? 'Someone else' : ['build', 'system', ''].includes(id) ? 'Sales Suite' : id), [people, user]);
}

/** A moment in the person's time zone. */
export function useMoment(): (at: string) => string {
  const { timeZone } = useArea();
  return useCallback((at) => formatDateTime(at, timeZone), [timeZone]);
}

/** Every design of a kind, or of one object. `null` loads nothing. */
export function useDesigns<B = JsonObject>(kind: DesignKind | null, object?: string | null): Loaded<readonly Design<B>[]> {
  const api = useApi();
  const loaded = useLoad(kind && `designs ${kind} ${object ?? ''}`, () => api.designs<B>(kind!, object));
  useDesignChanges(({ designs }) => { if (designs.some((d) => d.kind === kind)) loaded.reload(); });
  return loaded;
}
