import { useState, type ReactNode } from 'react';
import { Button, ButtonIcon, Icon, InlineAlert, Modal } from '../../../ui';
import { LockedNotice } from '../../designs/windows';
import { useAskToLeave } from '../../frame/leave';
import { put } from '../model/report';
import { WORDS } from '../windows/SaveWindow';
import type { ItemEditor } from './useItemEditor';

export interface EditorBarProps {
  readonly editor: ItemEditor;
  /** Small above the name: "REPORT". */
  readonly over: ReactNode;
  /** Behind the name: the report type. */
  readonly after?: ReactNode;
  /** Left of Undo. */
  readonly before?: ReactNode;
  /** Between Redo and the save buttons. */
  readonly children: ReactNode;
}
/** The white bar of both builders: the name with its pencil at the left, the buttons at the right. */
export function EditorBar({ editor, over, after, before, children }: EditorBarProps) {
  const [typing, setTyping] = useState<string | null>(null);
  const { kind, label, body, change, design } = editor;
  const done = (): void => { if (typing?.trim()) change(put(body, WORDS[kind].title, typing.trim())); setTyping(null); };
  return (
    <header className="rp-bar">
      <div className="rp-bar-title">
        <Icon name={kind === 'report' ? 'standard:report' : 'standard:dashboard'} size="medium" />
        <div>
          <p>{over}</p>
          <div className="rp-bar-name">
            {typing === null
              ? <><h1 title={label}>{label}</h1>{design?.locked ? null : <ButtonIcon icon="utility:edit" size="x-small" label="Edit Name" onClick={() => setTyping(label)} />}</>
              : <input className="slds-input" aria-label={`${WORDS[kind].one} Name`} autoFocus maxLength={80} value={typing} onChange={(e) => setTyping(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') setTyping(null); }} />}
            {after}
          </div>
        </div>
      </div>
      <div className="lb-buttons">
        {before}
        <ButtonIcon icon="utility:undo" label="Undo" variant="border-filled" disabled={!editor.undo} onClick={() => editor.undo?.()} />
        <ButtonIcon icon="utility:redo" label="Redo" variant="border-filled" disabled={!editor.redo} onClick={() => editor.redo?.()} />
        {children}
      </div>
    </header>
  );
}

/** What stands under the bar: why it can't be changed, what went wrong, and the question about a newer version. */
export function EditorNotices({ editor, onReload }: { readonly editor: ItemEditor; readonly onReload: () => void }) {
  const ask = useAskToLeave();
  const { design, error, newer, clear, busy, kind } = editor;
  return (
    <>
      {design?.locked ? <LockedNotice design={design} /> : null}
      {error ? <InlineAlert variant="error">{error} <Button variant="base" onClick={clear}>Dismiss</Button></InlineAlert> : null}
      {newer !== null ? (
        <Modal title="A newer version was saved" onClose={clear} footerStart={<Button onClick={() => { clear(); ask(onReload); }}>Open the Newer Version</Button>} footer={<><Button onClick={clear}>Cancel</Button><Button variant="brand" disabled={busy} onClick={() => void editor.save(newer)}>Save Mine</Button></>}>
          <p>Someone saved version {newer} of this {kind} while you were working on it. Save yours on top of it, or open the newer one and lose your changes. Both stay under Versions.</p>
        </Modal>
      ) : null}
    </>
  );
}
