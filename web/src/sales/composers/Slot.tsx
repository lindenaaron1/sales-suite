import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * The dock takes a minimized window off the page. A composer therefore draws into elements of its own, which are only
 * moved in and out of the dock, so that what was typed stays.
 */
export interface ComposerPlace { readonly body: HTMLElement; readonly foot: HTMLElement }

export function Slot({ element, focus = false }: { readonly element: HTMLElement; readonly focus?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.append(element);
    const from = document.activeElement;
    const start = (): boolean => {
      const field = element.querySelector<HTMLElement>('input, textarea, [contenteditable="true"]');
      field?.focus();
      return field !== null;
    };
    // The fields come once the window's design and start values are read; the person may be typing elsewhere by then.
    const watch = new MutationObserver(() => { if (document.activeElement !== from || start()) watch.disconnect(); });
    if (focus && !start()) watch.observe(element, { childList: true, subtree: true });
    return () => { watch.disconnect(); element.remove(); };
  }, [element, focus]);
  return <div ref={box} className="dl-composer" />;
}

export const InPlace = ({ place, body, foot }: { readonly place: ComposerPlace; readonly body: ReactNode; readonly foot: ReactNode }) => <>{createPortal(body, place.body)}{createPortal(foot, place.foot)}</>;
