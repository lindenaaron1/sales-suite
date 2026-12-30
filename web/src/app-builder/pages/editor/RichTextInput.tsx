import { useId, useState } from 'react';
import { messageOf } from '../../../sales/api/client';
import { Button, InlineAlert, Input, Modal, RichTextEditor } from '../../../ui';
import { PICTURE_TYPES, readPicture } from '../../frame/picture';
import type { ChoiceProps } from './choices';

interface Address { readonly address: string; readonly alt: string }
interface Asked { readonly what: 'link' | 'image'; readonly answer: (value: Address | null) => void }

const TOOLS = ['format', 'font', 'size', 'color', 'bold', 'italic', 'underline', 'strikethrough', 'bulletedList', 'numberedList', 'indent', 'outdent', 'left', 'center', 'right', 'link', 'image', 'clear'] as const;
const WITHOUT_PICTURES = TOOLS.filter((t) => t !== 'image');

export type RichTextInputProps = Omit<ChoiceProps, 'value' | 'onChange'> & {
  readonly value: string;
  readonly onChange: (html: string) => void;
  /** False for a text that has to stay short: a picture is kept inside it. */
  readonly pictures?: boolean;
};

/** Rich text whose link and picture buttons open a window. */
export function RichTextInput({ value, onChange, pictures = true, ...props }: RichTextInputProps) {
  const [asked, setAsked] = useState<Asked | null>(null);
  const ask = (what: Asked['what']): Promise<Address | null> => new Promise((resolve) => setAsked({ what, answer: (v) => { setAsked(null); resolve(v); } }));
  const askImage = async (): Promise<{ src: string; alt: string } | null> => {
    const given = await ask('image');
    return given && { src: given.address, alt: given.alt };
  };
  return (
    <>
      <RichTextEditor {...props} tools={pictures ? TOOLS : WITHOUT_PICTURES} value={value} onChange={onChange} minHeight={160} onAskLink={async () => (await ask('link'))?.address ?? null} onAskImage={askImage} />
      {asked?.what === 'link' ? <LinkWindow onAnswer={asked.answer} /> : asked ? <PictureWindow onAnswer={asked.answer} /> : null}
    </>
  );
}

// What `cleanHtml` keeps.
const LINK = /^(https?:\/\/|\/(?![/\\])|mailto:)\S+$/i;
interface WindowProps { readonly onAnswer: Asked['answer'] }

function LinkWindow({ onAnswer }: WindowProps) {
  const [address, setAddress] = useState('https://');
  const [tried, setTried] = useState(false);
  const good = LINK.test(address.trim()) && address.trim() !== 'https://';
  const add = (): void => { setTried(true); if (good) onAnswer({ address: address.trim(), alt: '' }); };
  return (
    <Modal title="Insert Link" onClose={() => onAnswer(null)} footer={<><Button onClick={() => onAnswer(null)}>Cancel</Button><Button variant="brand" onClick={add}>Insert</Button></>}>
      <div className="lb-form">
        <Input label="Link Address" required autoFocus value={address} onChange={setAddress} error={tried && !good ? 'Enter a full web address, such as https://www.example.com.' : null} />
      </div>
    </Modal>
  );
}

function PictureWindow({ onAnswer }: WindowProps) {
  const id = useId();
  const [picture, setPicture] = useState<string | null>(null);
  const [alt, setAlt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const read = (file: File | undefined): void => {
    if (!file) return;
    setError(null);
    readPicture(file).then(setPicture, (e: unknown) => setError(messageOf(e)));
  };
  return (
    <Modal title="Insert Image" onClose={() => onAnswer(null)} footer={<><Button onClick={() => onAnswer(null)}>Cancel</Button><Button variant="brand" disabled={picture === null} onClick={() => picture && onAnswer({ address: picture, alt: alt.trim() })}>Insert</Button></>}>
      <div className="lb-form">
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        <label className="slds-form-element__label" htmlFor={id}>Image</label>
        <input id={id} type="file" accept={PICTURE_TYPES} onChange={(e) => read(e.target.files?.[0])} />
        {picture ? <img src={picture} alt="" style={{ maxWidth: '100%', maxHeight: 240, objectFit: 'contain' }} /> : null}
        <Input label="Alternate Text" value={alt} onChange={setAlt} helpText="Read out to people who can't see the picture." />
        <p>The picture is kept in the page itself. It can be at most 300 KB.</p>
      </div>
    </Modal>
  );
}
