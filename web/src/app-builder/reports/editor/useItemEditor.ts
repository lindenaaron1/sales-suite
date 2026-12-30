import { useEffect, useRef, useState } from 'react';
import { CrmError, messageOf } from '../../../sales/api/client';
import { useToast } from '../../../ui';
import type { Design, JsonObject } from '../../engine';
import { useUnsaved } from '../../frame/leave';
import { text } from '../../../../../packages/platform/src/reports/body';
import { useReportApi, type ReportItemKind } from '../api';
import { isChanged, redo, saved, startSteps, step, undo, type Steps } from '../model/steps';
import { saveItem, WORDS } from '../windows/SaveWindow';

export interface ItemEditor {
  readonly kind: ReportItemKind;
  readonly design: Design | null;
  readonly body: JsonObject;
  readonly label: string;
  /** Changes with the same key one after another are one Undo step. */
  readonly change: (body: JsonObject, key?: string) => void;
  readonly undo: (() => void) | null;
  readonly redo: (() => void) | null;
  readonly dirty: boolean;
  readonly busy: boolean;
  readonly error: string | null;
  /** Somebody saved this newer version in the meantime. */
  readonly newer: number | null;
  readonly clear: () => void;
  /** Saves under its own name; false when it did not work. */
  readonly save: (over?: number) => Promise<boolean>;
  /** It was saved another way: by the Save As or the Properties window. */
  readonly took: (design: Design) => void;
}

/** What the report builder and the dashboard builder have in common: undo, redo, saving, and the warning before leaving. */
export function useItemEditor(kind: ReportItemKind, first: Design | null, start: JsonObject): ItemEditor {
  const api = useReportApi();
  const toast = useToast();
  const [design, setDesign] = useState(first);
  const [steps, setSteps] = useState<Steps<JsonObject>>(() => startSteps(start, first === null));
  const [state, setState] = useState<Pick<ItemEditor, 'busy' | 'error' | 'newer'>>({ busy: false, error: null, newer: null });
  const dirty = !design?.locked && isChanged(steps);
  useUnsaved(dirty);
  const [name, version] = [design?.name, design?.version];
  useEffect(() => {
    // Only the order of the Recent list depends on it.
    if (name) void api.viewed(kind, name).catch(() => undefined);
  }, [api, kind, name, version]);
  const label = text(steps.now[WORDS[kind].title]) ?? design?.label ?? '';

  const save = async (over?: number): Promise<boolean> => {
    if (!design) return false;
    setState({ busy: true, error: null, newer: null });
    try {
      const wanted = steps.now;
      const done = await saveItem(api, kind, { design, name: design.name, label: label.trim() || design.label, body: wanted, over });
      setDesign(done);
      setSteps((s) => saved(s, wanted));
      setState({ busy: false, error: null, newer: null });
      toast({ variant: 'success', title: `${WORDS[kind].one} "${done.label}" was saved.` });
      return true;
    } catch (e) {
      const newer = e instanceof CrmError && e.status === 409 && typeof e.current === 'number' ? e.current : null;
      setState({ busy: false, error: newer === null ? messageOf(e) : null, newer });
      return false;
    }
  };
  const back = steps.past.length > 0 ? () => setSteps(undo) : null;
  const forward = steps.future.length > 0 ? () => setSteps(redo) : null;
  useUndoKeys(back, forward);
  return {
    kind, design, body: steps.now, label, dirty, ...state, undo: back, redo: forward, save,
    change: (body, key) => { setState((s) => (s.error ? { ...s, error: null } : s)); setSteps((s) => step(s, body, key ?? null)); },
    clear: () => setState({ busy: false, error: null, newer: null }),
    took: (d) => { setDesign(d); setSteps((s) => saved({ ...s, now: d.body as JsonObject }, d.body as JsonObject)); },
  };
}

/** Ctrl+Z and Ctrl+Y, except in a text box, which has its own. */
function useUndoKeys(back: (() => void) | null, forward: (() => void) | null): void {
  const now = useRef({ back, forward });
  now.current = { back, forward };
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || (e.target as Element | null)?.closest?.('input, textarea, [contenteditable="true"], [role="dialog"]')) return;
      const letter = e.key.toLowerCase();
      const run = letter === 'z' && !e.shiftKey ? now.current.back : letter === 'y' || (letter === 'z' && e.shiftKey) ? now.current.forward : null;
      if (run) { e.preventDefault(); run(); }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
}
