import type { JsonObject } from '../../engine';
import { sameJson } from '../flow';
import { findElement, flowType, START, startOf } from './body';
import { copyElements, pasteElements, type Clip, type Place } from './edit';
import { lockBroken, type LockedPart } from './locks';
import { slotsAt } from './slots';

/** What one Undo step brings back. */
export interface FlowDraft {
  readonly label: string;
  readonly body: JsonObject;
}

export interface FlowState {
  readonly past: readonly FlowDraft[];
  readonly now: FlowDraft;
  readonly future: readonly FlowDraft[];
  /** As the server has it; null for an automation that was never saved. */
  readonly saved: FlowDraft | null;
  readonly locks: readonly LockedPart[];
  /** Why nothing here can be changed; null when it can. */
  readonly readOnly: string | null;
  /** The chosen cards. With exactly one, its panel is open. */
  readonly selected: readonly string[];
  /** New for each panel that opens. A panel stays the same one when its element gets another name. */
  readonly panel: number;
  readonly clip: Clip;
  /** An element whose fault path was asked for and is still empty. */
  readonly openFault: string | null;
  /** Changes with the same key one after another are one Undo step, so a typed word is not undone letter by letter. */
  readonly key: string | null;
  /** Why the last change was refused, with a number that is new each time. */
  readonly refused: { readonly reason: string; readonly at: number } | null;
}

export type FlowAction =
  /** `body` as a function gets the newest automation: a window opened from a panel may have changed it since the panel was drawn. */
  | { readonly type: 'edit'; readonly body: JsonObject | ((now: JsonObject) => JsonObject); readonly label?: string; readonly key?: string; readonly select?: string | null; readonly renames?: boolean }
  | { readonly type: 'select'; readonly names: readonly string[] }
  | { readonly type: 'toggle'; readonly name: string }
  | { readonly type: 'copy'; readonly names: readonly string[] }
  | { readonly type: 'paste'; readonly place: Place }
  | { readonly type: 'openFault'; readonly name: string | null }
  | { readonly type: 'undo' | 'redo' }
  | { readonly type: 'saved'; readonly draft: FlowDraft; readonly locks: readonly LockedPart[] };

const MOST_STEPS = 200;

export interface OpenedFlow { readonly draft: FlowDraft; readonly isNew: boolean; readonly locks: readonly LockedPart[]; readonly readOnly: string | null }
export const openFlow = ({ draft, isNew, locks, readOnly }: OpenedFlow): FlowState =>
  ({
    past: [], now: draft, future: [], saved: isNew ? null : draft, locks, readOnly, panel: 0, clip: [], openFault: null, key: null, refused: null,
    // A new flow that starts by itself first needs to know when.
    selected: isNew && readOnly === null && ['record', 'scheduled'].includes(flowType(draft.body)) ? [START] : [],
  });

export const isDirty = ({ now, saved }: FlowState): boolean => saved === null || (now !== saved && (now.label !== saved.label || !sameJson(now.body, saved.body)));

const exists = (body: JsonObject, name: string): boolean => name === START || findElement(body, name) !== undefined;

/** Drops what the selection and the empty fault path no longer have on the canvas. */
function tidy(s: FlowState): FlowState {
  const selected = s.selected.every((n) => exists(s.now.body, n)) ? s.selected : s.selected.filter((n) => exists(s.now.body, n));
  const openFault = s.openFault !== null && exists(s.now.body, s.openFault) && !slotsAt(s.now.body, s.openFault).some((w) => w.role === 'fault') ? s.openFault : null;
  return selected === s.selected && openFault === s.openFault ? s : { ...s, selected, openFault };
}

const refuse = (s: FlowState, reason: string): FlowState => ({ ...s, refused: { reason, at: (s.refused?.at ?? 0) + 1 } });

function change(s: FlowState, now: FlowDraft, key: string | null): FlowState {
  if (now.label === s.now.label && (now.body === s.now.body || sameJson(now.body, s.now.body))) return s;
  if (s.readOnly !== null) return refuse(s, s.readOnly);
  const broken = s.saved && lockBroken(s.saved.body, now.body, s.locks);
  if (broken) return refuse(s, broken);
  if (key !== null && key === s.key) return tidy({ ...s, now, future: [] });
  return tidy({ ...s, past: [...s.past.slice(1 - MOST_STEPS), s.now], now, future: [], key });
}

const choose = (s: FlowState, selected: readonly string[]): FlowState =>
  ({ ...s, selected, panel: selected.length === s.selected.length && selected.every((n, i) => n === s.selected[i]) ? s.panel : s.panel + 1 });

export function editFlow(s: FlowState, action: FlowAction): FlowState {
  switch (action.type) {
    case 'edit': {
      const body = typeof action.body === 'function' ? action.body(s.now.body) : action.body;
      const next = change(s, { label: action.label ?? s.now.label, body }, action.key ?? null);
      if (action.select === undefined || next.now.body !== body) return next;
      const selected = action.select === null ? [] : [action.select];
      return action.renames ? { ...next, selected } : choose(next, selected);
    }
    case 'select': return { ...choose(s, action.names), key: null };
    case 'toggle': return { ...choose(s, s.selected.includes(action.name) ? s.selected.filter((n) => n !== action.name) : [...s.selected.filter((n) => n !== START), action.name]), key: null };
    case 'copy': return { ...s, clip: copyElements(s.now.body, action.names) };
    case 'paste': {
      if (s.clip.length === 0) return s;
      const { body, names } = pasteElements(s.now.body, action.place, s.clip);
      const next = change(s, { ...s.now, body }, null);
      return next.now.body === body ? choose(next, names.length === 1 ? names : []) : next;
    }
    case 'openFault': return s.readOnly !== null && action.name !== null ? refuse(s, s.readOnly) : { ...s, openFault: action.name };
    case 'undo': {
      const back = s.past.at(-1);
      return back ? tidy({ ...s, past: s.past.slice(0, -1), now: back, future: [s.now, ...s.future], key: null }) : s;
    }
    case 'redo': {
      const [next, ...future] = s.future;
      return next ? tidy({ ...s, past: [...s.past, s.now], now: next, future, key: null }) : s;
    }
    case 'saved': return { ...s, saved: action.draft, locks: action.locks, key: null };
  }
}

/** The label is written in the automation's own JSON too. */
export const relabel = (s: FlowState, label: string): FlowAction => ({ type: 'edit', label, body: { ...s.now.body, label }, key: 'label' });

export const objectOfStart = (body: JsonObject): string | null => { const object = startOf(body)['object']; return typeof object === 'string' && object !== '' ? object : null; };
