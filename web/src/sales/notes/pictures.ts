import { useEffect, useRef, useState } from 'react';
import { useNoteCalls } from './calls';

const PICTURE = /\/api\/crm\/notes\/pictures\/[0-9a-f-]{36}/g;
export const picturesIn = (html: string): readonly string[] => [...new Set(html.match(PICTURE) ?? [])];

type Shown = ReadonlyMap<string, string>;
/** The server's addresses become the ones of what was fetched, and back. */
export const toShown = (html: string, shown: Shown): string => html.replace(PICTURE, (src) => shown.get(src) ?? src);
export const toSaved = (html: string, shown: Shown): string => [...shown].reduce((text, [src, here]) => text.replaceAll(here, src), html);

/** Whether a text ready to be saved shows a picture copied out of another note. That address means nothing once its window is closed. */
export const hasForeignPicture = (saved: string): boolean => /<img[^>]*\ssrc="blob:/.test(saved);

/**
 * The pictures of a note's text. An `<img>` can't show the sign-in to the server, so each picture is fetched here and
 * shown from the browser's memory. `ready` is false until all are there; one that can't be fetched stays a broken picture.
 */
export function useNotePictures(html: string) {
  const { picture } = useNoteCalls();
  const [shown, setShown] = useState<Shown>(new Map());
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const asked = useRef(new Set<string>());
  const made = useRef<string[]>([]);
  const missing = picturesIn(html).filter((src) => !shown.has(src) && !failed.has(src));
  const add = (src: string, content: Blob): string => {
    const here = URL.createObjectURL(content);
    made.current.push(here);
    setShown((all) => new Map(all).set(src, here));
    return here;
  };
  useEffect(() => {
    for (const src of missing) {
      if (asked.current.has(src)) continue;
      asked.current.add(src);
      picture(src).then((content) => add(src, content), () => setFailed((all) => new Set(all).add(src)));
    }
  });
  useEffect(() => () => { for (const here of made.current) URL.revokeObjectURL(here); }, []);
  return { ready: missing.length === 0, shown, add };
}
