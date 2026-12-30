import { useEffect, useRef, useState, type RefObject } from 'react';
import { Button, cx } from '../ui';

/** Copies a text. A browser that doesn't allow it gets the text marked instead, so that Ctrl+C copies it. */
export function useCopy(text: string, box: RefObject<HTMLElement | null>): { readonly done: boolean; readonly copy: () => Promise<void> } {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setDone(false), 3_000);
    } catch {
      if (box.current) window.getSelection()?.selectAllChildren(box.current);
    }
  };
  return { done, copy };
}

/** A text with a button that copies it. */
export function Copy({ text, label, words = false, autoFocus }: { readonly text: string; readonly label: string; /** Something to say, not something to paste in a terminal. */ readonly words?: boolean; readonly autoFocus?: boolean }) {
  const box = useRef<HTMLPreElement>(null);
  const { done, copy } = useCopy(text, box);
  return (
    <div className={cx('st-copy', words && 'st-copy_words')}>
      <pre ref={box} tabIndex={0} aria-label="Text to copy">{text}</pre>
      <Button aria-label={label} autoFocus={autoFocus} data-autofocus={autoFocus || undefined} onClick={() => void copy()}>{done ? 'Copied' : 'Copy'}</Button>
      <span role="status" className="slds-assistive-text">{done ? 'The text was copied.' : ''}</span>
    </div>
  );
}
