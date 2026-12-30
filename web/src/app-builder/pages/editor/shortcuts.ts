import { useEffect, useRef, type Dispatch } from 'react';
import type { EditorAction, EditorState } from './state';
import { clipboardReady } from './Toolbar';

export const SHORTCUTS: readonly { readonly keys: string; readonly text: string }[] = [
  { keys: 'Tab, Shift+Tab', text: 'Go from one component to the next' },
  { keys: 'Enter', text: 'In the list at the left: put the component after the selected one. On the canvas: select it' },
  { keys: 'Space, then the arrow keys', text: 'Pick a component up by its handle and move it. Space drops it, Escape puts it back' },
  { keys: 'Delete', text: 'Take the selected component off the page' },
  { keys: 'Ctrl+X, Ctrl+C, Ctrl+V', text: 'Cut, copy and paste the selected component' },
  { keys: 'Ctrl+Z, Ctrl+Y', text: 'Undo, redo' },
  { keys: 'Ctrl+S', text: 'Save' },
];

/** Someone who types, or answers a window, wants the browser's own keys. */
const isBusy = (target: EventTarget | null): boolean =>
  (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="listbox"], [role="menu"]') !== null) || document.querySelector('[role="dialog"][aria-modal="true"]') !== null;

interface ShortcutOptions {
  readonly state: EditorState;
  readonly dispatch: Dispatch<EditorAction>;
  readonly readOnly: boolean;
  readonly onSave: () => void;
}
export function useShortcuts(options: ShortcutOptions): void {
  const latest = useRef(options);
  latest.current = options;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.altKey) return;
      const { state, dispatch, readOnly, onSave } = latest.current;
      const key = e.key.toLowerCase();
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && key === 's') {
        e.preventDefault();
        if (document.querySelector('[role="dialog"][aria-modal="true"]') === null && !readOnly) onSave();
        return;
      }
      if (isBusy(e.target)) return;
      const run = (action: EditorAction, may = true): void => { if (!may) return; e.preventDefault(); dispatch(action); };
      const { copy, paste } = clipboardReady(state);
      if (ctrl && key === 'c') { if (window.getSelection()?.isCollapsed !== false) run({ type: 'copy' }, copy); return; }
      if (readOnly) return;
      if (ctrl && key === 'z') run({ type: e.shiftKey ? 'redo' : 'undo' });
      else if (ctrl && key === 'y') run({ type: 'redo' });
      else if (ctrl && key === 'x') run({ type: 'cut' }, copy);
      else if (ctrl && key === 'v') run({ type: 'paste' }, paste);
      else if (key === 'delete' && !ctrl) run({ type: 'remove' }, state.selected !== null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
