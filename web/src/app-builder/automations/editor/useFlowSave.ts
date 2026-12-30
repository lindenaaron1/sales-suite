import { useEffect, useMemo, useState } from 'react';
import { useToast } from '../../../ui';
import { CrmError, messageOf, type OpenDesign } from '../../api/client';
import type { Design, DesignProblem, JsonObject } from '../../engine';
import { useApi } from '../../frame/context';
import { elementsOf, nameOf, objects, screenFields, START, startOf } from '../model/body';
import type { FlowDraft } from '../model/state';

export interface SaveAs {
  readonly how: 'version' | 'flow';
  readonly name: string;
  readonly draft: FlowDraft;
}
export interface Saving {
  readonly busy: boolean;
  readonly error: string | null;
  /** Somebody saved a newer version in the meantime: its number, and what was being saved. */
  readonly newer: { readonly version: number; readonly wanted: SaveAs } | null;
  readonly clear: () => void;
  readonly save: (wanted: SaveAs, over?: number) => Promise<Design | null>;
  readonly activate: (design: Design, version: number | null) => Promise<Design | null>;
}

/** Saves, and switches an automation on and off. A save never touches the version that runs. */
export function useFlowSave(baseVersion: number | null, onSaved: (design: Design, wanted: SaveAs) => void): Saving {
  const api = useApi();
  const toast = useToast();
  const [now, setNow] = useState<Pick<Saving, 'busy' | 'error' | 'newer'>>({ busy: false, error: null, newer: null });
  const run = async <T,>(work: () => Promise<T>, refused: (e: unknown) => Saving['newer']): Promise<T | null> => {
    setNow({ busy: true, error: null, newer: null });
    try {
      const done = await work();
      setNow({ busy: false, error: null, newer: null });
      return done;
    } catch (e) {
      const newer = refused(e);
      setNow({ busy: false, error: newer ? null : messageOf(e), newer });
      return null;
    }
  };
  const save = (wanted: SaveAs, over?: number): Promise<Design | null> => run(async () => {
    const { name, how, draft } = wanted;
    const request = { kind: 'flow', name, label: draft.label.trim(), body: draft.body as JsonObject, summary: '' } as const;
    const base = how === 'flow' ? null : over ?? baseVersion;
    const { design } = base === null ? await api.create({ ...request, baseVersion: null }) : await api.save({ ...request, baseVersion: base });
    toast(design.version === base ? { title: `Nothing has changed since version ${base}, so no new version was made.` }
      : { variant: 'success', title: base === null ? `The automation "${design.label}" was saved.` : `Version ${design.version} of "${design.label}" was saved.` });
    onSaved(design, wanted);
    return design;
  }, (e) => (e instanceof CrmError && e.status === 409 && typeof e.current === 'number' ? { version: e.current, wanted } : null));
  const activate = (design: Design, version: number | null): Promise<Design | null> => run(async () => {
    const changed = await api.activate(design, { version });
    toast({ variant: 'success', title: version === null ? `"${design.label}" was deactivated.` : `Version ${version} of "${design.label}" was activated.` });
    return changed;
  }, () => null);
  return { ...now, save, activate, clear: () => setNow({ busy: false, error: null, newer: null }) };
}

export interface Check { readonly problems: readonly DesignProblem[]; readonly loading: boolean; readonly error: string | null }
/** What the server says about the automation, a moment after the last change. */
export function useCheck(name: string, { label, body }: FlowDraft): Check {
  const api = useApi();
  const [now, setNow] = useState<Check>({ problems: [], loading: true, error: null });
  useEffect(() => {
    let current = true;
    setNow((n) => ({ ...n, loading: true }));
    const wait = setTimeout(() => {
      api.call<readonly DesignProblem[]>('POST', '/builder/flows/validate', { name, label, body }).then(
        (problems) => { if (current) setNow({ problems, loading: false, error: null }); },
        (e: unknown) => { if (current) setNow({ problems: [], loading: false, error: messageOf(e) }); },
      );
    }, 700);
    return () => { current = false; clearTimeout(wait); };
  }, [api, name, label, body]);
  return now;
}

/** The element on the canvas a problem belongs to: outcomes, wait paths and screen components belong to theirs. */
export function useOwners(body: JsonObject): (at: string | null) => string | null {
  const owners = useMemo(() => {
    const map = new Map<string, string>([[START, START]]);
    for (const { node } of elementsOf(body)) {
      const own = nameOf(node);
      for (const inner of [...objects(node['rules']), ...objects(node['waitEvents']), ...(node['fields'] ? screenFields(node) : [])]) map.set(nameOf(inner), own);
    }
    for (const { node } of elementsOf(body)) map.set(nameOf(node), nameOf(node));
    for (const path of objects(startOf(body)['scheduledPaths'])) map.set(nameOf(path), START);
    return map;
  }, [body]);
  return (at) => (at === null ? null : owners.get(at) ?? null);
}

export type OpenFlow = OpenDesign<JsonObject>;
