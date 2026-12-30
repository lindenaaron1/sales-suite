import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ConfirmModal } from '../ui';
import { setBackGuard } from './back-guard';

/** What the question says before unsaved changes are lost. */
export interface LeaveWords {
  readonly title: string;
  readonly text: string;
  readonly stay: string;
  readonly leave: string;
}
const LEAVE: LeaveWords = { title: 'Leave without saving?', text: "What you changed here isn't saved yet. If you go on, you'll lose it.", stay: 'Keep Editing', leave: 'Leave Without Saving' };

const LEAVE_APP: LeaveWords = { ...LEAVE, text: "What you are writing in a window at the bottom of the page isn't saved yet. If you leave now, you'll lose it." };

/** A piece of the page that can be put away by itself: a tab, the record beside a list, a window. */
export interface Part { readonly parent: Part | null }
interface Entry { readonly words: LeaveWords; readonly close: () => void; readonly part: Part | null }

/** Every part of the screen that holds changes nobody saved yet, and how to close it when the person leaves without them. */
const unsaved = new Map<symbol, Entry>();
const isIn = (inner: Part | null, part: Part): boolean => {
  for (let at = inner; at; at = at.parent) if (at === part) return true;
  return false;
};
const entriesIn = (part: Part | null): [symbol, Entry][] => [...unsaved].filter(([, entry]) => !part || isIn(entry.part, part));
/** Changes in windows that stay open from page to page of their app. */
const staying = new Set<symbol>();
/** Text that saves itself in a moment, also when its page is left. */
const onItsWay = new Map<symbol, Part | null>();
/** Something on the screen would be lost by loading it again. */
export const hasUnsaved = (): boolean => unsaved.size > 0;
export const forgetUnsaved = (): void => unsaved.clear();
/** Forgets every change, also those in windows that stay open. */
export const forgetAll = (): void => { unsaved.clear(); staying.clear(); };

/** When a phone or e-mail link was last pressed: Chrome asks "Leave site?" for it too, although the page stays. */
let handedOver = -Infinity;
/** Gives a `tel:` address to the phone program from a button. */
export function handOver(address: string): void {
  handedOver = performance.now();
  window.location.assign(address);
}

interface Leave {
  /** Goes to another address of the program, after asking when something is not saved. */
  readonly go: (path: string, options?: { readonly replace?: boolean }) => void;
  /** Runs something that would lose unsaved changes, after asking. `out`: it also closes the windows that stay open from page to page. */
  readonly ask: (then: () => void, out?: boolean) => void;
  /** The same for what stands inside one part of the page: the rest of the page stays as it is. */
  readonly askFor: (part: Part, then: () => void) => void;
}
const Context = createContext<Leave | null>(null);

function useLeave(): Leave {
  const leave = useContext(Context);
  if (!leave) throw new Error('A part of the app was drawn outside its frame.');
  return leave;
}
export const useGo = (): Leave['go'] => useLeave().go;
export const useAskToLeave = (): Leave['ask'] => useLeave().ask;

const InPart = createContext<Part | null>(null);
/** Everything drawn inside belongs to `part` (from `usePart`). */
export const PartOfPage = ({ part, children }: { readonly part: Part; readonly children: ReactNode }) => <InPart.Provider value={part}>{children}</InPart.Provider>;

export interface OwnPart {
  readonly part: Part;
  /** Something inside is not saved. */
  readonly has: () => boolean;
  /** Runs what puts the part away, after asking when something inside is not saved. */
  readonly ask: (then: () => void) => void;
}
/** For a piece of the page that can be put away while the rest stays. Draw it inside `PartOfPage`. */
export function usePart(): OwnPart {
  const { askFor } = useLeave();
  const parent = useContext(InPart);
  return useMemo(() => newPart(parent, askFor), [parent, askFor]);
}
function newPart(parent: Part | null, askFor: Leave['askFor']): OwnPart {
  const part: Part = { parent };
  return { part, has: () => entriesIn(part).length > 0 || [...onItsWay.values()].some((of) => isIn(of, part)), ask: (then) => askFor(part, then) };
}
/** The same for several pieces beside each other, such as the tabs of a page, each by its id. */
export function useParts(): (id: string) => OwnPart {
  const { askFor } = useLeave();
  const parent = useContext(InPart);
  return useMemo(() => {
    const parts = new Map<string, OwnPart>();
    return (id) => {
      const part = parts.get(id) ?? newPart(parent, askFor);
      parts.set(id, part);
      return part;
    };
  }, [parent, askFor]);
}

/**
 * For a window the person types in: `close` is for its X, its Cancel and Escape, and asks first when something was typed.
 * Leaving the page asks too. After a save call `saved`, then close the window directly.
 */
export function useAskToClose(dirty: boolean, onClose: () => void): { readonly close: () => void; readonly saved: () => void } {
  const { part, ask } = usePart();
  const saved = useUnsaved(dirty, LEAVE, onClose, part);
  return { close: () => (dirty ? ask(onClose) : onClose()), saved };
}

/**
 * Tell the frame whether this part of the screen holds changes that are not saved. Gives back how to say that they are
 * saved now, for a part that goes to another page in the same moment. `close` is for a window that the next page would not
 * take away by itself.
 */
export function useUnsaved(dirty: boolean, words: LeaveWords = LEAVE, close?: () => void, own?: Part): () => void {
  const { title, text, stay, leave } = words;
  const entry = useRef<symbol | null>(null);
  const around = useContext(InPart);
  const part = own ?? around;
  const onLeave = useRef(close);
  onLeave.current = close;
  useEffect(() => {
    if (!dirty) return;
    const me = Symbol(title);
    entry.current = me;
    unsaved.set(me, { words: { title, text, stay, leave }, close: () => onLeave.current?.(), part });
    return () => void unsaved.delete(me);
  }, [dirty, title, text, stay, leave, part]);
  return useCallback(() => { if (entry.current) unsaved.delete(entry.current); }, []);
}

/** The same for a window that stays open while the person goes to other pages: only leaving its app or closing the tab loses it. */
export function useUnsavedInTab(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    const me = Symbol('window');
    staying.add(me);
    return () => void staying.delete(me);
  }, [dirty]);
}
/** The same for text that saves itself in a moment: only closing the tab loses it. */
export function useOnItsWay(dirty: boolean): void {
  const part = useContext(InPart);
  useEffect(() => {
    if (!dirty) return;
    const me = Symbol('text');
    onItsWay.set(me, part);
    return () => void onItsWay.delete(me);
  }, [dirty, part]);
}

/** True once the values of a form differ from what they were when it opened. */
export function useDiffers(...values: readonly unknown[]): boolean {
  const now = JSON.stringify(values);
  const [start] = useState(now);
  return now !== start;
}

export interface LeaveQuestionProps { readonly words?: LeaveWords; readonly onStay: () => void; readonly onLeave: () => void }
/** The one question of the program before typed text is lost. Enter and Escape keep the text. */
export const LeaveQuestion = ({ words = LEAVE, onStay, onLeave }: LeaveQuestionProps) => (
  <ConfirmModal title={words.title} cancelLabel={words.stay} confirmLabel={words.leave} startOnCancel onCancel={onStay} onConfirm={onLeave}>{words.text}</ConfirmModal>
);

/** The router numbers its history entries. */
const historyIndex = (): number => (window.history.state as { idx?: number } | null)?.idx ?? 0;

/** What to ask; undefined when nothing would be lost. */
function wordsFor(out: boolean, part: Part | null = null): LeaveWords | undefined {
  const [first] = entriesIn(part);
  return first?.[1].words ?? (out && staying.size > 0 ? LEAVE_APP : undefined);
}
interface Question { readonly words: LeaveWords; readonly run: () => void; readonly out: boolean; readonly part: Part | null }

export interface LeaveProviderProps {
  /** The address of an app with windows that stay open from page to page: going anywhere else closes them. */
  readonly home?: string;
  readonly children: ReactNode;
}
/** Asks before unsaved changes are lost: by a link here, the browser's Back button, or closing the tab. One for a whole app: there is one Back button. */
export function LeaveProvider({ home, children }: LeaveProviderProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const index = useRef(historyIndex());
  const goingBack = useRef(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const isOut = useCallback((path: string) => home !== undefined && !`${path.split(/[?#]/)[0]}/`.startsWith(`${home}/`), [home]);
  const ask = useCallback((run: () => void, out = false) => {
    const words = wordsFor(out);
    if (words) setQuestion({ words, run, out, part: null });
    else run();
  }, []);
  const askFor = useCallback((part: Part, run: () => void) => {
    const words = wordsFor(false, part);
    if (words) setQuestion({ words, run, out: false, part });
    else run();
  }, []);
  const leave = ({ run, out, part }: Question): void => {
    const left = entriesIn(part);
    for (const [key] of left) unsaved.delete(key);
    if (out) forgetAll();
    setQuestion(null);
    // What puts a part away takes its windows with it.
    if (!part) for (const [, { close }] of left) close();
    run();
  };

  useEffect(() => { index.current = historyIndex(); }, [location]);
  useEffect(() => {
    // Before the router hears of it: the address is put back first, and changed again once the person agrees.
    const onPop = (e: PopStateEvent): void => {
      if (goingBack.current) {
        goingBack.current = false;
        e.stopImmediatePropagation();
        return;
      }
      const by = historyIndex() - index.current;
      const out = isOut(window.location.pathname);
      if (!wordsFor(out) || by === 0) return;
      e.stopImmediatePropagation();
      goingBack.current = true;
      window.history.go(-by);
      ask(() => window.history.go(by), out);
    };
    const onClick = (e: MouseEvent): void => {
      const link = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (/^(tel|mailto|sms):/i.test(link?.getAttribute('href') ?? '')) handedOver = performance.now();
    };
    const onUnload = (e: BeforeUnloadEvent): void => { if (unsaved.size + staying.size + onItsWay.size > 0 && performance.now() - handedOver > 1000) e.preventDefault(); };
    setBackGuard(onPop);
    window.addEventListener('click', onClick, true);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      setBackGuard(null);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [ask, isOut]);

  const value = useMemo<Leave>(() => ({ ask, askFor, go: (path, options) => ask(() => void navigate(path, options), isOut(path)) }), [ask, askFor, isOut, navigate]);
  return (
    <Context.Provider value={value}>
      {children}
      {question ? <LeaveQuestion words={question.words} onStay={() => setQuestion(null)} onLeave={() => leave(question)} /> : null}
    </Context.Provider>
  );
}
