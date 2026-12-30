import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { RecordView } from '../../../../packages/platform/src/api.js';
import { LeaveQuestion } from '../../lib/unsaved';
import { ComposerDock, type ComposerItem, type IconName } from '../../ui';
import { useButtonText } from '../api/context';
import { ActivityForm } from './ActivityForm';
import { EmailForm } from './EmailForm';
import { Slot, type ComposerPlace } from './Slot';

export type ComposerKind = 'email' | 'task' | 'event' | 'call' | 'contact' | 'opportunity';
/** What a composer is about: its Name or Related To comes filled in. */
export interface ComposerAbout {
  readonly recordIds: readonly string[];
  readonly object: string | null;
  readonly record: RecordView | null;
  /** An address to write to, when an e-mail link was pressed. */
  readonly to?: string;
  readonly subject?: string;
  /** The e-mail template the Email window starts with, by its name in the Builder. */
  readonly template?: string;
  /** The window's name, when a button of its own opened it. */
  readonly title?: string;
}
export interface Composers {
  readonly open: (kind: ComposerKind, about?: ComposerAbout) => void;
}
const Context = createContext<Composers>({ open: () => undefined });
export const useComposers = (): Composers => useContext(Context);

/** The action each window belongs to: it gives the window its name. */
export const COMPOSER: Readonly<Record<ComposerKind, { readonly action: string; readonly icon: IconName }>> = {
  email: { action: 'SendEmail', icon: 'standard:email' },
  task: { action: 'NewTask', icon: 'standard:task' },
  event: { action: 'NewEvent', icon: 'standard:event' },
  call: { action: 'LogACall', icon: 'standard:log_a_call' },
  contact: { action: 'NewContact', icon: 'standard:contact' },
  opportunity: { action: 'NewOpportunity', icon: 'standard:opportunity' },
};
/** The window an action opens, by the name that pages, layouts and the "+" menu give it. */
export const composerOf = (action: string): ComposerKind | undefined => (Object.keys(COMPOSER) as ComposerKind[]).find((kind) => COMPOSER[kind].action === action);
const ABOUT_NOTHING: ComposerAbout = { recordIds: [], object: null, record: null };

interface OpenComposer {
  readonly id: string;
  readonly kind: ComposerKind;
  readonly about: ComposerAbout;
  readonly state: ComposerItem['state'];
  readonly place: ComposerPlace;
  /** Something was written that isn't saved: the X asks first. */
  readonly dirty: boolean;
  readonly onDirty: (dirty: boolean) => void;
}
let count = 0;

/** A composer's width with its margin, and what the app bar and the right edge take of the window. */
const EACH = 492;
const BESIDE = 110;
/** As many as fit stand side by side, the newest and `keep` among them; the others wait, minimized, under the count at the bottom left. */
export function fitting<T extends { readonly id: string; readonly state: ComposerItem['state'] }>(all: readonly T[], windowWidth: number, keep?: string): readonly T[] {
  const shown = all.filter((i) => i.state === 'open');
  const tooMany = shown.length - Math.max(1, Math.floor((windowWidth - BESIDE) / EACH));
  const away = new Set(shown.filter((i) => i.id !== keep).slice(0, Math.max(0, tooMany)).map((i) => i.id));
  return away.size ? all.map((i) => (away.has(i.id) ? { ...i, state: 'minimized' } : i)) : all;
}

/** The windows at the bottom right of the page. They stay open, with what was typed, while the person goes to other pages. */
export function ComposerProvider({ children }: { readonly children: ReactNode }) {
  const words = useButtonText();
  const [items, setItems] = useState<readonly OpenComposer[]>([]);
  const open = useCallback((kind: ComposerKind, about: ComposerAbout = ABOUT_NOTHING) => {
    count += 1;
    const id = `composer-${count}`;
    const place = { body: document.createElement('div'), foot: document.createElement('div') };
    place.foot.className = 'dl-composer-foot';
    const onDirty = (dirty: boolean): void => setItems((all) => all.map((i) => (i.id === id && i.dirty !== dirty ? { ...i, dirty } : i)));
    setItems((all) => fitting([...all, { id, kind, about, place, state: 'open', dirty: false, onDirty }], window.innerWidth, id));
  }, []);
  useEffect(() => {
    const fit = (): void => setItems((all) => fitting(all, window.innerWidth));
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  const [asking, setAsking] = useState<string | null>(null);
  const close = useCallback((id: string) => {
    setItems((all) => all.filter((i) => i.id !== id));
    setAsking((now) => (now === id ? null : now));
  }, []);
  const value = useMemo<Composers>(() => ({ open }), [open]);
  return (
    <Context.Provider value={value}>
      {children}
      {items.map((i) => (i.kind === 'email'
        ? <EmailForm key={i.id} about={i.about} place={i.place} onClose={() => close(i.id)} onDirty={i.onDirty} />
        : <ActivityForm key={i.id} kind={i.kind} about={i.about} place={i.place} onClose={() => close(i.id)} onDirty={i.onDirty} />))}
      {asking && <LeaveQuestion onStay={() => setAsking(null)} onLeave={() => close(asking)} />}
      <ComposerDock onStateChange={(id, state) => setItems((all) => fitting(all.map((i) => (i.id === id ? { ...i, state } : state === 'expanded' && i.state === 'expanded' ? { ...i, state: 'open' } : i)), window.innerWidth, id))}
        items={items.map((i) => ({ id: i.id, state: i.state, title: i.about.title ?? words(COMPOSER[i.kind].action), icon: COMPOSER[i.kind].icon, onClose: () => (i.dirty ? setAsking(i.id) : close(i.id)), footer: <Slot element={i.place.foot} />, children: <Slot element={i.place.body} focus /> }))} />
    </Context.Provider>
  );
}
