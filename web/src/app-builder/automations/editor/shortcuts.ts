import { useEffect, useRef, type Dispatch } from 'react';
import { START } from '../model/body';
import { placeAfter } from '../model/edit';
import type { FlowAction, FlowState } from '../model/state';

export const SHORTCUTS: readonly { readonly keys: string; readonly text: string }[] = [
  { keys: 'Tab, Shift+Tab', text: 'Go from one element to the next' },
  { keys: 'Enter', text: 'Choose the element and open its settings' },
  { keys: 'Shift+Click, or drag over the canvas', text: 'Choose several elements' },
  { keys: 'Delete', text: 'Delete the chosen elements' },
  { keys: 'Ctrl+X, Ctrl+C, Ctrl+V', text: 'Cut and copy the chosen elements, and paste them after the chosen one' },
  { keys: 'Ctrl+Z, Ctrl+Y', text: 'Undo, redo' },
  { keys: 'Ctrl+S', text: 'Save' },
];

const windowOpen = (): boolean => document.querySelector('[role="dialog"][aria-modal="true"]') !== null;
/** Someone who types, or answers a window, wants the browser's own keys. */
const isBusy = (target: EventTarget | null): boolean =>
  (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="listbox"], [role="menu"]') !== null) || windowOpen();

export const pastePlace = (state: FlowState) => placeAfter(state.now.body, state.selected.length === 1 ? state.selected[0]! : null);

interface ShortcutOptions {
  readonly state: FlowState;
  readonly dispatch: Dispatch<FlowAction>;
  readonly onSave: () => void;
  readonly onRemove: (names: readonly string[]) => void;
}
export function useShortcuts(options: ShortcutOptions): void {
  const latest = useRef(options);
  latest.current = options;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.altKey) return;
      const { state, dispatch, onSave, onRemove } = latest.current;
      const key = e.key.toLowerCase();
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && key === 's') { e.preventDefault(); if (!windowOpen()) onSave(); return; }
      if (isBusy(e.target)) return;
      const names = state.selected.filter((n) => n !== START);
      const run = (work: () => void, may = true): void => { if (!may) return; e.preventDefault(); work(); };
      if (ctrl && key === 'c') { if (window.getSelection()?.isCollapsed !== false) run(() => dispatch({ type: 'copy', names }), names.length > 0); return; }
      if (state.readOnly !== null) return;
      if (ctrl && key === 'z') run(() => dispatch({ type: e.shiftKey ? 'redo' : 'undo' }));
      else if (ctrl && key === 'y') run(() => dispatch({ type: 'redo' }));
      else if (ctrl && key === 'x') run(() => { dispatch({ type: 'copy', names }); onRemove(names); }, names.length > 0);
      else if (ctrl && key === 'v') run(() => dispatch({ type: 'paste', place: pastePlace(state) }), state.clip.length > 0);
      else if (key === 'delete' && !ctrl) run(() => onRemove(names), names.length > 0);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
