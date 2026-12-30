import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Guard } from './Items';

interface Part { readonly record: string | null; readonly label: string; readonly at: HTMLElement; readonly node: ReactNode }
type Keep = (id: string, label: string, node: ReactNode) => HTMLElement;
const KeepContext = createContext<Keep | null>(null);

/** Draws the parts that stay as long as this page of this record is open, also while their tab is closed or a rule hides them. */
export function KeptParts({ record, children }: { readonly record: string | null; readonly children: ReactNode }) {
  const [parts, setParts] = useState<ReadonlyMap<string, Part>>(new Map());
  const places = useMemo(() => new Map<string, HTMLElement>(), []);
  const keep = useCallback<Keep>((id, label, node) => {
    const at = places.get(id) ?? document.createElement('div');
    places.set(id, at);
    setParts((now) => new Map([...now].filter(([, part]) => part.record === record)).set(id, { record, label, at, node }));
    return at;
  }, [places, record]);
  return (
    <KeepContext.Provider value={keep}>
      {children}
      {[...parts].filter(([, part]) => part.record === record).map(([id, { label, at, node }]) => createPortal(<Guard label={label}>{node}</Guard>, at, `${record ?? ''}/${id}`))}
    </KeepContext.Provider>
  );
}

/** A part that goes on where it was when its tab is opened again. `id`: the same for the same part. */
export function Kept({ id, label, children }: { readonly id: string; readonly label: string; readonly children: ReactNode }) {
  const keep = useContext(KeepContext)!;
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!slot) return;
    const at = keep(id, label, children);
    // Moving it would take the cursor out of its fields.
    if (at.parentElement !== slot) slot.replaceChildren(at);
  }, [slot, keep, id, label, children]);
  return <div ref={setSlot} />;
}
