import { useState } from 'react';
import { Button, ConfirmModal, InlineAlert, Modal, Spinner, useToast } from '../../ui';
import type { BinEntry } from '../api/client';
import { erasedAt, partName } from '../designs/names';
import { useRequest } from '../designs/windows';
import { useApi, useLoad, useMoment, usePersonName } from '../frame/context';

export const ERASE_OBJECT = (label: string): string =>
  `Are you sure you want to erase "${label}", all its records and everything that belongs to it? This can't be undone. Only the backup copies that were made before imports into it are kept.`;

interface DeletedListProps {
  readonly title: string;
  readonly intro: string;
  readonly empty: string;
  /** The kind, and the object where only its parts are asked for: `kind=field&object=Lead`. */
  readonly query: string;
  readonly erase: { readonly title: string; readonly question: (label: string) => string };
  readonly said: { readonly back: (label: string) => string; readonly backMore: string; readonly erased: (label: string) => string };
  readonly onChange?: () => void;
  readonly onClose: () => void;
}

/** What was deleted, to bring it back or to erase it now. */
export function DeletedList({ title, intro, empty, query, erase: { title: eraseTitle, question }, said, onChange, onClose }: DeletedListProps) {
  const api = useApi();
  const toast = useToast();
  const person = usePersonName();
  const moment = useMoment();
  const bin = useLoad(`deleted ${query}`, () => api.call<readonly BinEntry[]>('GET', `/builder/bin?${query}`));
  const { busy, error, run } = useRequest();
  const [erasing, setErasing] = useState<BinEntry | null>(null);
  const undelete = (b: BinEntry): void => void run(async () => {
    const { note } = await api.binRestore(b.id);
    toast({ variant: 'success', title: said.back(b.label), message: [note, said.backMore].filter(Boolean).join(' ') });
    bin.reload();
    onChange?.();
  });
  const erase = (b: BinEntry): void => void run(async () => {
    setErasing(null);
    await api.binErase(b.id);
    toast({ variant: 'success', title: said.erased(b.label) });
    bin.reload();
  });
  return (
    <>
      <Modal title={title} size="medium" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
        <p>{intro}</p>
        {bin.error ?? error ? <InlineAlert variant="error">{bin.error ?? error}</InlineAlert> : null}
        {bin.data?.length === 0 ? <p className="lb-weak">{empty}</p> : bin.data ? (
          <table className="lb-table">
            <thead><tr><th scope="col">Action</th><th scope="col">Label</th><th scope="col">API Name</th><th scope="col">Deleted</th><th scope="col">By</th><th scope="col">Erased On</th></tr></thead>
            <tbody>
              {bin.data.map((b) => (
                <tr key={b.id}>
                  <td className="ob-row-actions"><Button variant="base" disabled={busy} aria-label={`Undelete ${b.label}`} onClick={() => undelete(b)}>Undelete</Button> <Button variant="base" disabled={busy} aria-label={`Erase ${b.label}`} onClick={() => setErasing(b)}>Erase</Button></td>
                  <th scope="row">{b.label}</th><td>{partName(b.name)}</td><td>{moment(b.deletedAt)}</td><td>{person(b.deletedBy)}</td><td>{erasedAt(b.expiresAt, moment)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : bin.loading ? <Spinner size="small" /> : null}
      </Modal>
      {erasing ? (
        <ConfirmModal title={eraseTitle} confirmLabel="Erase" destructive busy={busy} onCancel={() => setErasing(null)} onConfirm={() => erase(erasing)}>
          <p>{question(erasing.label)}</p>
        </ConfirmModal>
      ) : null}
    </>
  );
}
