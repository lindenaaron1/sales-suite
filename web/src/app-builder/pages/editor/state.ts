import { copyItem, findItem, freshCopy, removeItem, type PageBody, type PageClip } from '../../engine';
import { ancestorsOf, pasteSpot } from './tree';

/** What one Undo step brings back: the page's API name and everything in it. */
export interface PageDraft {
  readonly name: string;
  readonly body: PageBody;
}

export interface EditorState {
  readonly past: readonly PageDraft[];
  readonly now: PageDraft;
  readonly future: readonly PageDraft[];
  /** As the server has it; null for a page that was never saved. */
  readonly saved: PageDraft | null;
  /** The identifier of the component, field, tab or section whose properties show; null for the page itself. */
  readonly selected: string | null;
  /** The empty region that was clicked: Paste and Enter in the palette put the next thing there. */
  readonly target: { readonly region: string } | null;
  readonly clip: PageClip | null;
  /** The tab or accordion section that is open on the canvas, by the identifier of its tabset or accordion. */
  readonly open: Readonly<Record<string, string>>;
  /** Changes with the same key one after another are one Undo step, so a typed word is not undone letter by letter. */
  readonly key: string | null;
}

export type EditorAction =
  | { readonly type: 'edit'; readonly body: PageBody; readonly key?: string; readonly select?: string | null }
  | { readonly type: 'name'; readonly name: string }
  | { readonly type: 'select'; readonly id: string | null }
  | { readonly type: 'target'; readonly region: string }
  | { readonly type: 'open'; readonly owner: string; readonly part: string }
  | { readonly type: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' }
  | { readonly type: 'remove'; readonly id?: string }
  /** A copy right after it; the clipboard stays as it was. */
  | { readonly type: 'duplicate'; readonly id: string }
  | { readonly type: 'saved'; readonly draft: PageDraft };

const MOST_STEPS = 200;

export const startEditor = (now: PageDraft, isNew: boolean): EditorState => ({ past: [], now, future: [], saved: isNew ? null : now, selected: null, target: null, clip: null, open: {}, key: null });

export const isDirty = ({ now, saved }: EditorState): boolean => saved === null || (now !== saved && (now.name !== saved.name || JSON.stringify(now.body) !== JSON.stringify(saved.body)));

const step = (s: EditorState, now: PageDraft, key: string | null = null): EditorState => {
  if (key !== null && key === s.key) return { ...s, now, future: [] };
  return { ...s, target: null, past: [...s.past.slice(1 - MOST_STEPS), s.now], now, future: [], key };
};

/** Selecting something inside a closed tab opens the tabs around it. */
function select(s: EditorState, id: string | null): EditorState {
  if (id !== null && !findItem(s.now.body, id)) return { ...s, selected: null, target: null };
  const open = { ...s.open };
  if (id !== null) {
    const chain = [...ancestorsOf(s.now.body, id), id];
    chain.forEach((part, i) => {
      const owner = chain[i - 1];
      if (owner !== undefined) open[owner] = part;
    });
  }
  return { ...s, selected: id, target: null, open, key: null };
}

/** After Undo or Redo the selection stays only when it still exists. */
const keepSelection = (s: EditorState): EditorState => (s.selected !== null && !findItem(s.now.body, s.selected) ? { ...s, selected: null } : s);

function remove(s: EditorState, id: string | null): EditorState {
  if (id === null || !findItem(s.now.body, id)) return s;
  return { ...step(s, { ...s.now, body: removeItem(s.now.body, id) }), selected: null };
}

export function edit(s: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'edit': {
      if (action.body === s.now.body) return action.select === undefined ? s : select(s, action.select);
      const next = step(s, { ...s.now, body: action.body }, action.key ?? null);
      return action.select === undefined ? keepSelection(next) : { ...select(next, action.select), key: next.key };
    }
    case 'name': return step(s, { ...s.now, name: action.name }, 'name');
    case 'select': return s.selected === action.id && s.target === null ? s : select(s, action.id);
    case 'target': return { ...s, selected: null, target: { region: action.region }, key: null };
    case 'open': return { ...s, open: { ...s.open, [action.owner]: action.part } };
    case 'undo': {
      const back = s.past.at(-1);
      return back ? keepSelection({ ...s, past: s.past.slice(0, -1), now: back, future: [s.now, ...s.future], key: null }) : s;
    }
    case 'redo': {
      const [next, ...future] = s.future;
      return next ? keepSelection({ ...s, past: [...s.past, s.now], now: next, future, key: null }) : s;
    }
    case 'copy': return s.selected === null ? s : { ...s, clip: copyItem(s.now.body, s.selected) ?? s.clip };
    case 'cut': return remove(edit(s, { type: 'copy' }), s.selected);
    case 'paste': {
      const spot = s.clip && pasteSpot(s.now.body, s.target ?? s.selected, s.clip);
      if (!s.clip || !spot) return s;
      const clip = freshCopy(s.now.body, s.clip);
      const id = (clip.item.componentInstance ?? clip.item.fieldInstance)!.identifier;
      return select(step(s, { ...s.now, body: spot(clip) }), id);
    }
    case 'duplicate': {
      const clip = copyItem(s.now.body, action.id);
      return clip ? { ...edit({ ...s, selected: action.id, target: null, clip }, { type: 'paste' }), clip: s.clip } : s;
    }
    case 'remove': return remove(s, action.id ?? s.selected);
    case 'saved': return { ...s, saved: action.draft, key: null };
  }
}
