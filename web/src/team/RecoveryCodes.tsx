import { useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button, Checkbox } from '../ui';
import { useCopy } from './Copy';

/** The codes for a lost phone, shown once: copied, printed, and a tick before the person goes on. */
export function RecoveryCodes({ codes, name, doneLabel, busy = false, onDone }: { readonly codes: readonly string[]; readonly name?: string; readonly doneLabel: string; readonly busy?: boolean; readonly onDone: () => void }): ReactNode {
  const [saved, setSaved] = useState(false);
  const box = useRef<HTMLOListElement>(null);
  const text = useMemo(() => codes.join('\n'), [codes]);
  const { done, copy } = useCopy(text, box);
  const list = <ol ref={box} className="tm-codes" aria-label="Recovery codes">{codes.map((code) => <li key={code}>{code}</li>)}</ol>;
  return (
    <div className="tm-form">
      <p>If you lose your phone, one of these codes lets you in instead. Each one works once. Keep them where only you can find them, and not only on this computer. They are not shown again.</p>
      {list}
      <div className="tm-row">
        <Button icon="utility:copy" onClick={() => void copy()}>{done ? 'Copied' : 'Copy'}</Button>
        <Button icon="utility:page" onClick={() => window.print()}>Print</Button>
        <span role="status" className="slds-assistive-text">{done ? 'The codes were copied.' : ''}</span>
      </div>
      <Checkbox label="I have saved them" checked={saved} onChange={setSaved} />
      <div><Button variant="brand" disabled={!saved || busy} onClick={onDone}>{doneLabel}</Button></div>
      {createPortal(
        <div className="tm-print">
          <h1>Sales Suite: recovery codes{name ? ` of ${name}` : ''}</h1>
          <p>Printed on {new Date().toLocaleDateString('en-US', { dateStyle: 'long' })}. Each code works once.</p>
          <ol>{codes.map((code) => <li key={code}>{code}</li>)}</ol>
        </div>, document.body)}
    </div>
  );
}
