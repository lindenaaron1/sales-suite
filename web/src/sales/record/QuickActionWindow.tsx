import { useState } from 'react';
import type { ActionView, DescribeView, RecordView } from '../../../../packages/platform/src/api.js';
import type { RecordValues } from '../../../../packages/platform/src/contracts.js';
import { useAskToClose } from '../../lib/unsaved';
import { Button, InlineAlert, Modal } from '../../ui';
import { fieldNamed, useAllowed, useCrm, useFormCrm, useDescribeLoad, useLoad, useSession } from '../api/context';
import { errorsOf, partsOfField, sameValue, useDraft } from '../fields/draft';
import { ErrorSummary } from '../fields/EditFooter';
import { LayoutForm, requiredOf } from '../fields/LayoutForm';
import { namesFor } from '../fields/names';
import { Failed, Stencil } from '../ui/Stencil';
import { sectionsOf, type QuickActionBody } from './action-layout';
import { useActions } from './actions';
import { useSaveTogether } from './conflict';
import { withoutUsualOwner } from './give';
import { saveUnlessChanged } from './unless-changed';

export interface QuickActionWindowProps {
  readonly action: ActionView;
  /** The object of the page the button is on. */
  readonly object: string;
  readonly recordId: string | null;
  readonly onClose: () => void;
}

export function QuickActionWindow({ action, object, recordId, onClose }: QuickActionWindowProps) {
  const crm = useCrm();
  const session = useSession();
  const { team } = useAllowed();
  const body = (action.body ?? {}) as unknown as QuickActionBody;
  const update = body.type === 'Update';
  const target = update ? object : body.targetObject ?? object;
  const { data: describe, ...about } = useDescribeLoad(target);
  const start = useLoad(describe ? `${action.name}:${recordId ?? ''}` : null, async () => {
    const values = await crm.newDefaults(target, { parent: recordId, action: action.name });
    if (update && recordId) {
      const record = await crm.record(object, recordId);
      return { record, values, names: await namesFor(crm, session, describe!, values, record.display) };
    }
    const fresh = team ? withoutUsualOwner(values, target, session.user.id) : values;
    return { record: null, values: fresh, names: await namesFor(crm, session, describe!, fresh) };
  });
  if (!describe || !start.data) return <Modal title={action.label} size="record" onClose={onClose}>{about.error ? <Failed of={about} /> : start.error ? <Failed of={start} /> : <Stencil rows={6} />}</Modal>;
  return <QuickForm {...{ action, body, describe, recordId, onClose }} {...start.data} />;
}

interface QuickFormProps {
  readonly action: ActionView;
  readonly body: QuickActionBody;
  readonly describe: DescribeView;
  readonly recordId: string | null;
  readonly record: RecordView | null;
  readonly values: RecordValues;
  readonly names: Readonly<Record<string, string>>;
  readonly onClose: () => void;
}
function QuickForm({ action, body, describe, recordId, record, values, names, onClose }: QuickFormProps) {
  const crm = useFormCrm();
  const { apply } = useActions();
  const together = useSaveTogether();
  const sections = sectionsOf(body);
  const draft = useDraft({ ...record?.values, ...values }, names);
  const { close, saved } = useAskToClose(Object.keys(draft.changes()).length > 0, onClose);
  const [busy, setBusy] = useState(false);
  // The windows of a task's own buttons, with their one field, are narrower.
  const small = sections.every((s) => s.columns.flat().length <= 1);
  const save = async (): Promise<void> => {
    const missing = draft.problems(requiredOf(sections, describe, record === null, draft.values));
    if (Object.keys(missing).length) return draft.fail({ fields: missing, page: [], duplicate: false });
    setBusy(true);
    const shown = sections.flatMap((s) => s.columns.flat()).flatMap(({ field, behavior }) => {
      const def = field && behavior !== 'readonly' ? fieldNamed(describe, field) : undefined;
      return def ? partsOfField(def) : [];
    });
    // Only what the person or the action itself changed: the rest may have been changed by somebody else meanwhile.
    const sent = shown.filter((f) => fieldNamed(describe, f) && (f in values || !sameValue(draft.values[f], record?.values[f])));
    const wanted: RecordValues = Object.fromEntries(sent.map((f) => [f, draft.values[f] ?? null]));
    try {
      const send = (values: RecordValues, lastModified: string | undefined) => crm.action(action.name, { recordId, values, ...(lastModified && { lastModified }) });
      const met = record && together
        ? await together({ describe, object: describe.name, id: record.id, before: record, wanted, names: draft.names, save: send })
        : { saved: await saveUnlessChanged(record?.values ?? {}, wanted, (lastModified) => send(wanted, lastModified), (fields) => crm.record(describe.name, recordId!, fields)) };
      if (!met) return setBusy(false);
      saved();
      onClose();
      apply('saved' in met ? met.saved : { toast: null, changed: [{ object: describe.name, id: met.kept.id }] });
    } catch (error) {
      draft.fail(errorsOf(error, new Set(shown), describe));
      setBusy(false);
    }
    return undefined;
  };
  return (
    <Modal title={action.label} size={small ? 'small' : 'record'} requiredNote={!small} onClose={close}
      footer={<><ErrorSummary errors={draft.errors} describe={describe} /><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={() => void save()}>Save</Button></>}>
      {draft.errors.page.map((m) => <InlineAlert key={m} variant="error">{m}</InlineAlert>)}
      <LayoutForm describe={describe} sections={sections} draft={draft} record={record} />
    </Modal>
  );
}
