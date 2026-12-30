import { createContext, Suspense, useCallback, useContext, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import type { ActionResult, ActionView, RecordView, StartPlace } from '../../../../packages/platform/src/api.js';
import type { JsonObject, RecordValues } from '../../../../packages/platform/src/contracts.js';
import { actionSettingsOf } from '../../../../packages/platform/src/page-engine/index.js';
import { useToast } from '../../ui';
import { messageOf } from '../api/client';
import { objectNamed, useCrm, useSession, useTellChanges, type RecordRef } from '../api/context';
import type { ComposerKind } from '../composers/context';
import { useComposers } from '../composers/context';
import { useNavigation, useOwnAddress } from '../nav/context';
import { flowOf } from '../nav/links';
import { FlowWindow } from './FlowWindow';
import { LabelsWindow } from './LabelsWindow';
import { OwnerWindow } from './OwnerWindow';
import { QuickActionWindow } from './QuickActionWindow';
import { DeleteWindow } from './DeleteWindow';
import { NewActionableListWindow } from '../actionable-lists/NewListWindow';
import { RecordWindow } from './RecordWindow';
import { WaitingWindow } from './WaitingWindow';

/** What a button is pressed on. */
export interface ActionTarget {
  readonly object: string;
  /** One record on its page, the ticked rows of a list, or none (New). */
  readonly ids: readonly string[];
  readonly record?: RecordView | null;
  /** The part of a page that shows the action under words of its own. */
  readonly shownBy?: { readonly page: string; readonly part: string };
}
/** A window another part of the app brings (Convert, Add to Campaign...). */
export interface ActionWindowProps extends ActionTarget {
  readonly action: ActionView;
  readonly onClose: () => void;
}
export type ActionWindows = Readonly<Record<string, ComponentType<ActionWindowProps>>>;

export interface NewOptions {
  readonly defaults?: RecordValues;
  /** The record it is made from: its lookup is filled in. */
  readonly parent?: string | null;
  /** Opens the new record's page. A related list and the "+" menu stay where they are. */
  readonly open?: boolean;
  /** The window's title, when it is not "New" and the object. */
  readonly title?: string;
}

export interface Actions {
  readonly run: (action: ActionView, on: ActionTarget) => void;
  readonly edit: (object: string, id: string) => void;
  readonly create: (object: string, options?: NewOptions) => void;
  readonly clone: (object: string, id: string) => void;
  readonly remove: (object: string, id: string, name: string, after?: 'list' | 'stay') => void;
  readonly labels: (object: string, ids: readonly string[]) => void;
  /** "Change Owner" of these records; `inTurn` gives them to the people who take turns. */
  readonly owner: (object: string, ids: readonly string[], inTurn?: boolean) => void;
  readonly flow: (name: string, label: string, recordId: string | null) => void;
  /** Shows an answer's message, tells the page what changed, and opens what it says. */
  readonly apply: (result: ActionResult | null | undefined) => void;
}
const nothing = (): void => undefined;
/** On a canvas nothing happens. */
const Context = createContext<Actions>({ run: nothing, edit: nothing, create: nothing, clone: nothing, remove: nothing, labels: nothing, owner: nothing, flow: nothing, apply: nothing });
export const useActions = (): Actions => useContext(Context);

type Open =
  | { readonly kind: 'new'; readonly object: string; readonly options: NewOptions }
  | { readonly kind: 'edit' | 'clone'; readonly object: string; readonly id: string }
  | { readonly kind: 'delete'; readonly object: string; readonly id: string; readonly name: string; readonly after: 'list' | 'stay' }
  | { readonly kind: 'labels'; readonly object: string; readonly ids: readonly string[] }
  | { readonly kind: 'owner'; readonly object: string; readonly ids: readonly string[]; readonly inTurn: boolean }
  | { readonly kind: 'flow'; readonly name: string; readonly label: string; readonly recordId: string | null; readonly inputs?: JsonObject; readonly retURL?: string | null; readonly button?: boolean; readonly place?: StartPlace }
  | { readonly kind: 'quick' | 'other'; readonly action: ActionView; readonly on: ActionTarget };

const COMPOSERS: Readonly<Record<string, ComposerKind>> = { NewTask: 'task', NewEvent: 'event', LogACall: 'call', SendEmail: 'email', EmailHighlightAction: 'email' };
const NEW: Readonly<Record<string, string>> = { NewContact: 'Contact', NewOpportunity: 'Opportunity', NewAccount: 'Account', NewLead: 'Lead', NewCampaign: 'Campaign' };

export function ActionProvider({ windows = {}, children }: { readonly windows?: ActionWindows; readonly children: ReactNode }) {
  const crm = useCrm();
  const session = useSession();
  const tell = useTellChanges();
  const toast = useToast();
  const compose = useComposers();
  const { links, go } = useNavigation();
  const ownAddress = useOwnAddress();
  const [open, setOpen] = useState<Open | null>(null);
  const close = useCallback(() => setOpen(null), []);

  const apply = useCallback((result: ActionResult | null | undefined) => {
    if (!result) return;
    if (result.toast) {
      const { variant, title, message, record } = result.toast;
      const at = record ? title.indexOf(`"${record.name}"`) + 1 : 0;
      toast({
        variant, message, hasLink: at > 0,
        title: record && at > 0 ? <>{title.slice(0, at)}<a href={links.record(record.object, record.id)}>{record.name}</a>{title.slice(at + record.name.length)}</> : title,
      });
    }
    tell(result.changed);
    if (!result.open) return;
    if ('url' in result.open) window.open(result.open.url, '_blank', 'noopener');
    else go(links.record(result.open.object, result.open.id));
  }, [toast, tell, go, links]);

  const run = useCallback((action: ActionView, on: ActionTarget) => {
    const [id = null] = on.ids;
    const { target } = action;
    if (action.type === 'flow') return setOpen({ kind: 'flow', name: target, label: action.label, recordId: id, button: true, place: { kind: 'quickAction', name: action.name, record: id, ...on.shownBy } });
    if (action.type === 'quickAction' && action.body?.['type'] === 'SendEmail') {
      const { subject, template } = actionSettingsOf(action.body);
      return compose.open('email', { recordIds: on.ids, object: on.object, record: on.record ?? null, title: action.label, ...(subject && { subject }), ...(template && { template }) });
    }
    if (action.type === 'quickAction') return setOpen({ kind: 'quick', action, on });
    if (action.type === 'component') return setOpen({ kind: 'other', action, on });
    if (action.type === 'url') {
      // Such an automation knows only the record its address names, not the page's or the ticked rows'.
      const flow = flowOf(target);
      if (flow) return setOpen({ kind: 'flow', label: action.label, button: true, place: { kind: 'button', name: action.name, record: id, ...on.shownBy }, ...flow });
      if (/^\/(?![/\\])/.test(target)) go(ownAddress(target) ?? target);
      // No button writes an e-mail by itself: only the Email window looks at who asked not to get any.
      else if (/^https?:\/\//i.test(target)) window.open(target, '_blank', 'noopener');
      else if (/^mailto:/i.test(target)) toast({ variant: 'error', title: `"${action.label}" can't open an e-mail address.`, message: 'E-mail starts from the Email window, which checks who opted out.' });
      else toast({ variant: 'error', title: `"${action.label}" can't open this address.` });
      return undefined;
    }
    if (windows[target]) return setOpen({ kind: 'other', action, on });
    const composer = COMPOSERS[target];
    if (composer) return compose.open(composer, { recordIds: on.ids, object: on.object, record: on.record ?? null });
    const made = NEW[target];
    if (made) return setOpen({ kind: 'new', object: made, options: { parent: id, open: true } });
    switch (target) {
      case 'New': return setOpen({ kind: 'new', object: on.object, options: { open: true } });
      case 'Edit': return id ? setOpen({ kind: 'edit', object: on.object, id }) : undefined;
      case 'Clone': return id ? setOpen({ kind: 'clone', object: on.object, id }) : undefined;
      case 'Delete': return id ? setOpen({ kind: 'delete', object: on.object, id, name: on.record?.display[objectNamed(session, on.object)?.nameField ?? 'Name'] ?? '', after: 'list' }) : undefined;
      case 'AssignLabel': return on.ids.length ? setOpen({ kind: 'labels', object: on.object, ids: on.ids }) : undefined;
      case 'FollowUpTask': case 'FollowUpEvent': {
        const { Subject = null, WhoId = null, WhatId = null } = on.record?.values ?? {};
        return setOpen({ kind: 'new', object: target === 'FollowUpTask' ? 'Task' : 'Event', options: { title: 'Follow Up', defaults: { Subject, WhoId, WhatId } } });
      }
      case 'CompleteTask': {
        if (!id) return undefined;
        const done = on.record?.values['IsClosed'] === true;
        crm.update('Task', id, { values: { Status: done ? 'Not Started' : 'Completed' } })
          .then(() => tell([{ object: 'Task', id }]), (error: unknown) => toast({ variant: 'error', title: messageOf(error) }));
        return undefined;
      }
      case 'PrintableView': return window.print();
      case 'Refresh':
        if (id) tell([{ object: on.object, id }]);
        return undefined;
      default: return setOpen({ kind: 'other', action, on });
    }
  }, [windows, compose, session, crm, apply, tell, toast, go, ownAddress]);

  const actions = useMemo<Actions>(() => ({
    run, apply,
    edit: (object, id) => setOpen({ kind: 'edit', object, id }),
    clone: (object, id) => setOpen({ kind: 'clone', object, id }),
    create: (object, options = {}) => {
      const composer: ComposerKind | null = object === 'Task' ? 'task' : object === 'Event' ? 'event' : null;
      if (composer && !options.open) compose.open(composer, { recordIds: options.parent ? [options.parent] : [], object: null, record: null });
      else setOpen({ kind: 'new', object, options });
    },
    remove: (object, id, name, after = 'stay') => setOpen({ kind: 'delete', object, id, name, after }),
    labels: (object, ids) => setOpen({ kind: 'labels', object, ids }),
    owner: (object, ids, inTurn = false) => setOpen({ kind: 'owner', object, ids, inTurn }),
    flow: (name, label, recordId) => setOpen({ kind: 'flow', name, label, recordId }),
  }), [run, apply, compose]);

  return <Context.Provider value={actions}>{children}{open && <OpenWindow key={JSON.stringify(open)} open={open} windows={windows} onClose={close} />}</Context.Provider>;
}

function OpenWindow({ open, windows, onClose }: { readonly open: Open; readonly windows: ActionWindows; readonly onClose: () => void }) {
  switch (open.kind) {
    case 'new': return open.object === 'ActionableList' ? <NewActionableListWindow open={open.options.open === true} onClose={onClose} /> : <RecordWindow mode="new" object={open.object} id={null} options={open.options} onClose={onClose} />;
    case 'edit': case 'clone': return <RecordWindow mode={open.kind} object={open.object} id={open.id} options={{ open: open.kind === 'clone' }} onClose={onClose} />;
    case 'delete': return <DeleteWindow {...open} onClose={onClose} />;
    case 'labels': return <LabelsWindow ids={open.ids} onClose={onClose} />;
    case 'owner': return <OwnerWindow {...open} onClose={onClose} />;
    case 'flow': return <FlowWindow name={open.name} label={open.label} recordId={open.recordId} inputs={open.inputs} retURL={open.retURL} button={open.button} place={open.place} onClose={onClose} />;
    case 'quick': return <QuickActionWindow action={open.action} object={open.on.object} recordId={open.on.ids[0] ?? null} onClose={onClose} />;
    default: {
      const Window = windows[open.action.target] ?? WaitingWindow;
      return <Suspense fallback={null}><Window action={open.action} {...open.on} onClose={onClose} /></Suspense>;
    }
  }
}

export type { RecordRef };
