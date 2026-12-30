import { useRef, useState } from 'react';
import { Button, ComposerDock, ConfirmModal, DatePicker, Input, Modal, Popover, UtilityBar, useToast, type ComposerItem, type ModalProps } from '..';

/** A window that a click beside it closes, with a calendar and a second window of the same kind. */
function CallWindow({ name, onName, onClose }: { readonly name: string; readonly onName: (name: string) => void; readonly onClose: () => void }) {
  const [date, setDate] = useState<string | null>(null);
  const [second, setSecond] = useState(false);
  return (
    <Modal title="Log a Call" titleAlign="left" closeOnBackdrop onClose={onClose} footer={<><Button onClick={() => setSecond(true)}>New Contact</Button><Button variant="brand" onClick={onClose}>Save</Button></>}>
      <Input label="Subject" value={name} onChange={onName} />
      <DatePicker label="Date" value={date} onChange={setDate} />
      {second && <Modal title="New Contact" closeOnBackdrop onClose={() => setSecond(false)}><Input label="Last Name" value="" onChange={() => undefined} /></Modal>}
    </Modal>
  );
}

export function SurfacesPage() {
  const [modal, setModal] = useState<ModalProps['size'] | 'call' | 'confirm' | null>(null);
  const [pop, setPop] = useState(false);
  const [name, setName] = useState('');
  const [composers, setComposers] = useState<ComposerItem[]>([]);
  const [utility, setUtility] = useState<string | null>(null);
  const at = useRef<HTMLButtonElement | null>(null);
  const toast = useToast();
  const close = (): void => setModal(null);
  const compose = (id: string): void => setComposers((c) => [...c.filter((x) => x.id !== id), { id, title: id, icon: 'standard:email', state: 'open', onClose: () => setComposers((l) => l.filter((x) => x.id !== id)), footer: <Button variant="brand">Send</Button>, children: <div className="slds-p-around_medium"><Input label="Subject" value={name} onChange={setName} /></div> }]);
  return (
    <div style={{ padding: '260px 16px 16px', height: '100vh', position: 'relative' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {(['small', 'medium', 'large', 'full'] as const).map((s) => <Button key={s} onClick={() => setModal(s)}>{`Modal ${s}`}</Button>)}
        <Button onClick={() => setModal('call')}>Log a Call</Button><Button onClick={() => setModal('confirm')}>Delete it</Button>
        <button ref={at} type="button" className="slds-button slds-button_neutral" onClick={() => setPop((o) => !o)}>Popover</button>
        {(['success', 'error', 'warning', 'info'] as const).map((v) => <Button key={v} onClick={() => toast({ variant: v, title: v === 'success' ? <>Lead <a href="#x">&quot;Avery Example&quot;</a> was created.</> : `A ${v} message`, message: v === 'error' ? 'Review the fields.' : undefined })}>{`Toast ${v}`}</Button>)}
        <Button onClick={() => compose('New Email')}>Compose</Button><Button onClick={() => compose('New Task')}>Compose task</Button>
      </div>
      <Popover open={pop} anchor={at} onClose={() => setPop(false)} title="Avery Example" side="bottom">Widget Works</Popover>
      {modal === 'call' ? <CallWindow name={name} onName={setName} onClose={close} />
        : modal === 'confirm' ? <ConfirmModal title="Delete Lead" confirmLabel="Delete" destructive onCancel={close} onConfirm={close}>Are you sure you want to delete this lead?</ConfirmModal>
          : modal ? <Modal title="New Lead" size={modal} requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="outline-brand">Save &amp; New</Button><Button variant="brand" onClick={close}>Save</Button></>}><Input label="Last Name" required value={name} onChange={setName} /><Input label="Company" value="" onChange={() => undefined} /></Modal> : null}
      <ComposerDock items={composers} onStateChange={(id, state) => setComposers((c) => c.map((x) => (x.id === id ? { ...x, state } : x)))} />
      <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0 }}><UtilityBar openId={utility} onOpenChange={setUtility} items={[{ id: 'phone', label: 'Phone', icon: 'utility:call', content: 'The phone panel' }]} /></div>
    </div>
  );
}
