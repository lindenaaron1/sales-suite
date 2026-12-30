import { useCallback, useRef, useState } from 'react';

const NARROW = 600;

/** Whether a card stands in a narrow column, where blocks of labels and values take the place of a table. */
export function useNarrow(): { readonly narrow: boolean; readonly box: (element: HTMLElement | null) => void } {
  const [narrow, setNarrow] = useState(false);
  const watching = useRef<ResizeObserver | null>(null);
  const box = useCallback((element: HTMLElement | null) => {
    watching.current?.disconnect();
    watching.current = null;
    if (!element) return;
    setNarrow(element.clientWidth > 0 && element.clientWidth < NARROW);
    if (typeof ResizeObserver === 'undefined') return;
    watching.current = new ResizeObserver(([entry]) => { if (entry && entry.contentRect.width > 0) setNarrow(entry.contentRect.width < NARROW); });
    watching.current.observe(element);
  }, []);
  return { narrow, box };
}
