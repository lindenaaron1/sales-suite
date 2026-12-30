import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode } from 'react';
import { useDescriber } from '../../../sales/api/context';
import type { ListOption } from '../../../ui';
import type { DescribeView, JsonObject } from '../../engine';
import { useApi, useDesigns, useLoad, useSession } from '../../frame/context';
import { nameOf, replaceNode } from '../model/body';
import { lockedWhole, lockOf } from '../model/locks';
import { catalogOf, FlowScope, objectsUsed, type ActionInfo, type FlowOutputs } from '../model/scope';
import type { FlowAction, FlowState } from '../model/state';

export interface Editor {
  readonly name: string;
  readonly state: FlowState;
  readonly body: JsonObject;
  readonly dispatch: Dispatch<FlowAction>;
  readonly scope: FlowScope;
  /** Loads the fields of an object, for a step through a lookup. */
  readonly want: (object: string) => void;
  readonly objects: readonly ListOption[];
  readonly actions: readonly ActionInfo[];
  /** Opens "New Resource"; `then` gets the name of what was made. */
  readonly newResource: (then?: (name: string) => void) => void;
  readonly editResource: (name: string) => void;
}
const Context = createContext<Editor | null>(null);

export function useEditor(): Editor {
  const editor = useContext(Context);
  if (!editor) throw new Error('A part of the automation editor was drawn outside of it.');
  return editor;
}

/** The descriptions of every object the automation uses, and of those a picker steps into. */
function useCatalog(body: JsonObject) {
  const describe = useDescriber();
  const [views, setViews] = useState<ReadonlyMap<string, DescribeView>>(new Map());
  const asked = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // The session changed with somebody's save: the fields may be others now.
  useEffect(() => { asked.current.clear(); }, [describe]);
  const want = useCallback((object: string) => {
    if (!object || asked.current.has(object)) return;
    asked.current.add(object);
    // An object that is gone stays unknown; the check of the automation says so.
    describe(object).then((view) => { if (alive.current) setViews((v) => new Map(v).set(object, view)); }, () => undefined);
  }, [describe]);
  const used = objectsUsed(body).join(' ');
  useEffect(() => { used.split(' ').forEach(want); }, [used, want]);
  return { catalog: useMemo(() => catalogOf(views.values()), [views]), want };
}

export interface EditorProviderProps extends Pick<Editor, 'name' | 'state' | 'dispatch' | 'newResource' | 'editResource'> { readonly children: ReactNode }
export function EditorProvider({ name, state, dispatch, newResource, editResource, children }: EditorProviderProps) {
  const api = useApi();
  const { objects } = useSession();
  const { body } = state.now;
  const { catalog, want } = useCatalog(body);
  const actions = useLoad('flow actions', () => api.call<readonly ActionInfo[]>('GET', '/builder/flows/actions')).data ?? NO_ACTIONS;
  const objectLabel = useCallback((object: string) => objects.find((o) => o.name === object)?.label ?? object, [objects]);
  const flows = useDesigns<JsonObject>(body['subflows'] ? 'flow' : null).data ?? NO_FLOWS;
  const scope = useMemo(() => new FlowScope(name, body, catalog, actions, objectLabel, flows), [name, body, catalog, actions, objectLabel, flows]);
  const options = useMemo(() => objects.map((o): ListOption => ({ value: o.name, label: o.label, description: o.name })).sort((a, b) => a.label.localeCompare(b.label)), [objects]);
  const editor: Editor = { name, state, body, dispatch, scope, want, objects: options, actions, newResource, editResource };
  return <Context.Provider value={editor}>{children}</Context.Provider>;
}
const NO_ACTIONS: readonly ActionInfo[] = [];
const NO_FLOWS: readonly FlowOutputs[] = [];

/** What a panel gets for the element it shows. */
export interface NodeEdit {
  readonly kind: string;
  readonly node: JsonObject;
  /** Nothing in it can be changed. */
  readonly disabled: boolean;
  readonly lock: string | null;
  /** `key`: changes with the same key are one Undo step. */
  readonly change: (node: JsonObject, key?: string) => void;
}
export function useNodeEdit(kind: string, node: JsonObject): NodeEdit {
  const { dispatch, state } = useEditor();
  const name = nameOf(node);
  return {
    kind, node, lock: lockOf(state.locks, kind, name), disabled: state.readOnly !== null || lockedWhole(state.locks, kind, name),
    change: (next, key) => dispatch({ type: 'edit', body: (now) => replaceNode(now, kind, name, next), ...(key !== undefined && { key: `${name} ${key}` }) }),
  };
}
