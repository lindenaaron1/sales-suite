import { createContext, Fragment, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

type Draw = (close: () => void) => ReactNode;
/** Opens a window on top of what is open now; the answer closes it again. */
export type OpenOnTop = (draw: Draw) => () => void;

const Context = createContext<OpenOnTop | null>(null);
/** Null where the app draws only a part of itself, such as on the App Builder's canvas: nothing opens there. */
export const useStack = (): OpenOnTop | null => useContext(Context);

/**
 * Windows that a field opens on top of its own form. They are drawn here, beside the pages and not inside the field:
 * React would hand their keys and focus to the form or the table cell around the field, which would take Enter as its own Save.
 */
export function StackProvider({ children }: { readonly children: ReactNode }) {
  const [open, setOpen] = useState<readonly { readonly id: number; readonly draw: Draw }[]>([]);
  const last = useRef(0);
  const close = useCallback((id: number) => setOpen((all) => all.filter((w) => w.id !== id)), []);
  const add = useCallback<OpenOnTop>((draw) => {
    const id = ++last.current;
    setOpen((all) => [...all, { id, draw }]);
    return () => close(id);
  }, [close]);
  const drawn = useMemo(() => open.map(({ id, draw }) => <Fragment key={id}>{draw(() => close(id))}</Fragment>), [open, close]);
  return <Context.Provider value={add}>{children}{drawn}</Context.Provider>;
}
