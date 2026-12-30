import { useState } from 'react';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { text } from '../../../../../packages/platform/src/reports/body';
import { messageOf } from '../../../sales/api/client';
import { PICTURE_TYPES, readPicture } from '../../frame/picture';
import { Button, InlineAlert, Input, Modal, RichTextEditor } from '../../../ui';
import { useAskToClose, useDiffers } from '../../frame/leave';

export interface WordsWindowProps {
  readonly kind: 'text' | 'image';
  readonly raw: JsonObject | null;
  readonly onApply: (raw: JsonObject) => void;
  readonly onClose: () => void;
}
/** A widget with words, or with a picture from this computer. */
export function WordsWindow({ kind, raw, onApply, onClose }: WordsWindowProps) {
  const [html, setHtml] = useState(text(raw?.['text']) ?? '');
  const [image, setImage] = useState(text(raw?.['image']));
  const [about, setAbout] = useState(text(raw?.['imageDescription']) ?? '');
  const [error, setError] = useState<string | null>(null);
  const read = (file: File | undefined): void => {
    if (!file) return;
    readPicture(file).then((picture) => { setImage(picture); setError(null); }, (e: unknown) => setError(messageOf(e)));
  };
  const ready = kind === 'text' ? html.replace(/<[^>]*>|&nbsp;/g, '').trim() !== '' : image !== null;
  const apply = (): void => onApply(kind === 'text' ? { ...raw, componentType: 'Text', text: html } : { ...raw, componentType: 'Image', image, imageDescription: about.trim() });
  const { close } = useAskToClose(useDiffers(html, image, about), onClose);
  return (
    <Modal title={`${raw ? 'Edit' : 'Add'} ${kind === 'text' ? 'Text' : 'Image'} Widget`} size="medium" onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={!ready} onClick={apply}>{raw ? 'Update' : 'Add'}</Button></>}>
      <div className="lb-form">
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        {kind === 'text' ? <RichTextEditor label="Text" value={html} minHeight={160} pictures="any" onChange={setHtml} /> : (
          <>
            <label className="slds-form-element__label" htmlFor="rp-image">Image</label>
            <input id="rp-image" type="file" accept={PICTURE_TYPES} onChange={(e) => read(e.target.files?.[0])} />
            {image ? <img src={image} alt="" style={{ maxWidth: '100%', maxHeight: 240, objectFit: 'contain' }} /> : null}
            <Input label="Description" helpText="Read out in place of the picture." value={about} maxLength={255} onChange={setAbout} />
          </>
        )}
      </div>
    </Modal>
  );
}
