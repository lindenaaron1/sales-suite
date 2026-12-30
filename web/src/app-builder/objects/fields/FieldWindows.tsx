import { useState } from 'react';
import { Button, ConfirmModal, InlineAlert, Modal, Spinner, useToast } from '../../../ui';
import { LOSS_IS_FINAL } from '../../designs/needs';
import { UsesList, useRequest } from '../../designs/windows';
import type { Design, FieldDef, JsonObject, ObjectDef } from '../../engine';
import { useApi, useLoad } from '../../frame/context';
import { deleteCheck, previewChange } from './requests';

interface FieldWindowProps {
  readonly object: ObjectDef;
  readonly field: Pick<FieldDef, 'name' | 'label' | 'usedByProgram'>;
  readonly onClose: () => void;
}

const records = (n: number): string => (n === 1 ? '1 record has' : `${n.toLocaleString('en-US')} records have`);

const targetOf = (object: ObjectDef, field: FieldWindowProps['field']) => ({ kind: 'field' as const, name: `${object.name}.${field.name}`, label: field.label });

/** "Where is this used?" */
export function UsesWindow({ object, field, onClose }: FieldWindowProps) {
  const api = useApi();
  const uses = useLoad(`uses field ${object.name}.${field.name}`, () => api.uses({ kind: 'field', name: `${object.name}.${field.name}` }));
  return (
    <Modal title="Where is this used?" onClose={onClose} footer={<Button variant="brand" onClick={onClose}>OK</Button>}>
      {uses.error ? <InlineAlert variant="error">{uses.error}</InlineAlert> : null}
      {field.usedByProgram ? <p><strong>Used by the program.</strong> {field.usedByProgram}</p> : null}
      {uses.data ? uses.data.length ? <><p>"{field.label}" is used in:</p><UsesList uses={uses.data} onLeave={onClose} taking={{ target: targetOf(object, field), onTaken: uses.reload }} /></> : <p>Nothing in the App Builder uses "{field.label}".</p> : uses.loading ? <Spinner size="small" /> : null}
    </Modal>
  );
}

/** Says what stops the deletion, or what goes with the field; it stays under Deleted Fields for 15 days. */
export function DeleteFieldWindow({ object, field, onClose, onDone }: FieldWindowProps & { readonly onDone: () => void }) {
  const api = useApi();
  const toast = useToast();
  const check = useLoad(`delete ${object.name}.${field.name}`, () => deleteCheck(api, object.name, field.name));
  const { busy, error, run } = useRequest();
  const others = check.data?.uses.filter((u) => !u.letsGo) ?? [];
  const leaves = check.data?.uses.filter((u) => u.letsGo) ?? [];
  if (field.usedByProgram) {
    return (
      <Modal title="Delete Custom Field" onClose={onClose} footer={<Button variant="brand" onClick={onClose}>OK</Button>}>
        <InlineAlert variant="warning">{field.usedByProgram}</InlineAlert>
      </Modal>
    );
  }
  if (check.data && !check.data.canDelete) {
    return (
      <Modal title="Delete Custom Field" onClose={onClose} footer={<Button variant="brand" onClick={onClose}>OK</Button>}>
        <InlineAlert variant="warning">{others.length ? `"${field.label}" is used, so it can't be deleted. Remove it first from:` : check.data.locked ? `"${field.label}" is locked, so it can't be deleted.` : `"${field.label}" is a standard field, so it can't be deleted.`}</InlineAlert>
        {others.length ? <UsesList uses={others} onLeave={onClose} taking={{ target: targetOf(object, field), onTaken: check.reload }} /> : null}
      </Modal>
    );
  }
  const remove = (): void => void run(async () => {
    await api.remove({ kind: 'field', name: `${object.name}.${field.name}` });
    toast({ variant: 'success', title: `The field "${field.label}" was deleted.`, message: 'It stays under Deleted Fields for 15 days, with its values.' });
    onDone();
  });
  return (
    <ConfirmModal title="Delete Custom Field" confirmLabel="Delete" busy={busy || !check.data} onCancel={onClose} onConfirm={remove}>
      {check.error ?? error ? <InlineAlert variant="error">{check.error ?? error}</InlineAlert> : null}
      {check.data ? (
        <>
          <p>Are you sure you want to delete "{field.label}"? You can bring it back, with its values, for 15 days. After that it is erased.</p>
          {check.data.recordsWithValue === null ? <p>The field is encrypted, so how many records have a value in it can't be counted.</p> : check.data.recordsWithValue > 0 ? <p><strong>{records(check.data.recordsWithValue)} a value in this field.</strong></p> : null}
          {leaves.length ? <><p>It is also taken off:</p><UsesList uses={leaves} onLeave={onClose} /></> : null}
        </>
      ) : <Spinner size="small" label="Looking where it is used" />}
    </ConfirmModal>
  );
}

/** A save the person still has to agree to, because values would be lost. */
export interface PendingSave { readonly body: JsonObject; readonly label: string; readonly warning: string; readonly summary: string }

/** Saves a field. What would lose values is asked first; what can't be done is said in the server's words. */
export function useSaveField(object: ObjectDef, design: Design, onSaved: (design: Design) => void) {
  const api = useApi();
  const { busy, error, clear, run } = useRequest();
  const [pending, setPending] = useState<PendingSave | null>(null);
  const put = async (label: string, body: JsonObject, summary: string, confirmDataLoss: boolean): Promise<void> => {
    const request = { kind: 'field' as const, name: design.name, label, body, baseVersion: design.version, summary, ...(confirmDataLoss && { confirmDataLoss }) };
    const { design: saved } = await api.save(request);
    setPending(null);
    onSaved(saved);
  };
  return {
    busy, error, clear, pending, dismiss: () => setPending(null),
    agree: () => { if (pending) void run(() => put(pending.label, pending.body, pending.summary, true)); },
    save: (label: string, body: JsonObject, summary: string) => void run(async () => {
      const plan = await previewChange(api, object.name, design.name.split('.')[1]!, body);
      if (plan.refused) throw new Error(plan.refused);
      if (plan.warning) setPending({ body, label, summary, warning: plan.warning });
      else await put(label, body, summary, false);
    }),
  };
}

export function LossWindow({ saving }: { readonly saving: ReturnType<typeof useSaveField> }) {
  if (!saving.pending) return null;
  return (
    <ConfirmModal title="Some values will be lost" confirmLabel="Change It Anyway" busy={saving.busy} onCancel={saving.dismiss} onConfirm={saving.agree}>
      {saving.error ? <InlineAlert variant="error">{saving.error}</InlineAlert> : null}
      <p>{saving.pending.warning}</p>
      <p>{LOSS_IS_FINAL}</p>
    </ConfirmModal>
  );
}
