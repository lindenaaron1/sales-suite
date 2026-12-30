import { useRef } from 'react';
import { MOST_PICTURE_BYTES } from '../../../../packages/platform/src/notes-api.js';
import { RichText, RichTextEditor, useToast } from '../../ui';
import { messageOf } from '../api/client';
import { Stencil } from '../ui/Stencil';
import { useNoteCalls } from './calls';
import { hasForeignPicture, toSaved, toShown, useNotePictures } from './pictures';

const TOOLS = ['bold', 'italic', 'underline', 'strikethrough', 'bulletedList', 'numberedList', 'indent', 'outdent', 'image'] as const;
type Picked = { readonly src: string; readonly alt: string } | null;

export interface NoteBodyProps {
  readonly value: string;
  readonly onChange: (html: string) => void;
  readonly disabled?: boolean;
  readonly minHeight?: number;
  /** The note a picture goes with; made first when there is none yet. Without it there is no Image button. */
  readonly noteId?: () => Promise<string>;
}

/** The text of a note, with its pictures. */
export function NoteBody({ value, onChange, disabled, minHeight = 280, noteId }: NoteBodyProps) {
  const { addPicture } = useNoteCalls();
  const toast = useToast();
  const { ready, shown, add } = useNotePictures(value);
  const all = useRef(shown);
  all.current = shown;
  const input = useRef<HTMLInputElement | null>(null);
  const waiting = useRef<((picked: Picked) => void) | null>(null);
  const told = useRef(false);
  const change = (html: string): void => {
    const saved = toSaved(html, all.current);
    const foreign = hasForeignPicture(saved);
    if (foreign && !told.current) toast({ variant: 'warning', title: 'A picture from another note is not saved here.', message: 'Take it out and add it to this note with the Image button.' });
    told.current = foreign;
    onChange(saved);
  };
  const answer = (picked: Picked): void => {
    waiting.current?.(picked);
    waiting.current = null;
  };
  const upload = async (file: File | undefined): Promise<Picked> => {
    if (!file || !noteId) return null;
    try {
      if (file.size > MOST_PICTURE_BYTES) throw new Error('This picture is larger than 5 MB.');
      const { src } = await addPicture(await noteId(), file);
      const here = add(src, file);
      // The editor tells the new text before the next drawing.
      all.current = new Map(all.current).set(src, here);
      return { src: here, alt: file.name };
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
      return null;
    }
  };
  if (!ready) return <Stencil rows={4} />;
  return (
    <>
      <RichTextEditor label="Compose text" placeholder="Enter a note..." value={toShown(value, shown)} disabled={disabled} minHeight={minHeight} tools={TOOLS} onChange={change}
        onAskImage={noteId && (() => new Promise<Picked>((done) => { answer(null); waiting.current = done; input.current?.click(); }))} />
      <input ref={input} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden aria-label="Picture"
        onChange={(e) => { const [file] = e.target.files ?? []; e.target.value = ''; void upload(file).then(answer); }} />
    </>
  );
}

export function NoteText({ html }: { readonly html: string }) {
  const { ready, shown } = useNotePictures(html);
  return ready ? <RichText html={toShown(html, shown)} /> : <Stencil rows={4} />;
}
