import { useEffect, useState } from 'react';
import type { DescribeView, RecordView } from '../../../../packages/platform/src/api.js';
import type { RecordValues } from '../../../../packages/platform/src/contracts.js';
import type { LayoutSection } from '../../../../packages/platform/src/page-engine/index.js';
import { useAskToClose } from '../../lib/unsaved';
import { Button, InlineAlert, Modal, useToast } from '../../ui';
import { fieldNamed, useAllowed, useCrm, useFormCrm, useDescribeLoad, useDescriber, useLoad, useSession, useTellChanges } from '../api/context';
import { namesFor } from '../fields/names';
import { errorsOf, newValues, partsOfField, useDraft } from '../fields/draft';
import { ErrorSummary } from '../fields/EditFooter';
import { LayoutForm, requiredOf, useLayout } from '../fields/LayoutForm';
import { useNavigation } from '../nav/context';
import { Failed, Stencil } from '../ui/Stencil';
import type { NewOptions } from './actions';
import { useSaveTogether } from './conflict';
import { withoutUsualOwner } from './give';

export interface RecordWindowProps {
  readonly mode: 'new' | 'edit' | 'clone';
  readonly object: string;
  readonly id: string | null;
  readonly options: NewOptions;
  readonly onClose: () => void;
  /** For a window that a lookup opened: takes the new record, and closes the window itself. No other page opens and there is no "Save & New". */
  readonly onSaved?: (record: RecordView, name: string) => void;
}

interface Start { readonly values: RecordValues; readonly names: Readonly<Record<string, string>>; readonly record: RecordView | null }

/** New, Edit and Clone: every section of the page layout in one window. */
export function RecordWindow({ mode: opened, object, id, options, onClose, onSaved }: RecordWindowProps) {
  const crm = useCrm();
  const session = useSession();
  const describer = useDescriber();
  const { team } = useAllowed();
  const fresh = (values: RecordValues): RecordValues => (team ? withoutUsualOwner(values, object, session.user.id) : values);
  const { data: describe, ...about } = useDescribeLoad(object);
  const sections = useLayout(object, describe);
  const [round, setRound] = useState(0);
  // "Save & New" goes on with an empty window, also after an edit or a clone.
  const mode = round === 0 ? opened : 'new';
  const start = useLoad<Start>(`${mode}:${object}:${id ?? ''}:${round}`, async () => {
    if (mode === 'new' || !id) {
      const [defaults, fields] = await Promise.all([crm.newDefaults(object, { parent: options.parent }), describer(object)]);
      const values = { ...fresh(defaults), ...options.defaults };
      return { values, names: await namesFor(crm, session, fields, values), record: null };
    }
    const record = await crm.record(object, id);
    return mode === 'edit' ? { values: record.values, names: record.display, record } : { values: fresh(await crm.cloneDefaults(object, id)), names: { ...record.display, OwnerId: session.user.name }, record: null };
  });
  const label = describe?.label ?? '';
  const title = mode === 'edit' ? `Edit ${start.data?.record?.display[describe?.nameField ?? 'Name'] ?? label}` : options.title ?? `New ${label}`;
  // Both ask for the same description: one press tries both again.
  const failed = { error: about.error ?? start.error, reload: () => { if (about.error) about.reload(); if (start.error) start.reload(); } };
  if (!describe || !sections || !start.data) {
    return <Modal title={describe ? title : failed.error ? 'This could not be opened' : 'Loading'} size="record" onClose={onClose}>{failed.error ? <Failed of={failed} /> : <Stencil rows={8} columns={2} />}</Modal>;
  }
  return <RecordForm key={round} {...{ mode, object, describe, sections, title, onClose, onSaved }} start={start.data} open={options.open === true} onAgain={() => setRound((n) => n + 1)} />;
}

interface FormProps {
  readonly mode: RecordWindowProps['mode'];
  readonly object: string;
  readonly describe: DescribeView;
  readonly sections: readonly LayoutSection[];
  readonly title: string;
  readonly start: Start;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onSaved: RecordWindowProps['onSaved'];
  readonly onAgain: () => void;
}

function RecordForm({ mode, object, describe, sections, title, start, open, onClose, onSaved, onAgain }: FormProps) {
  const crm = useFormCrm();
  const tell = useTellChanges();
  const toast = useToast();
  const { links, go } = useNavigation();
  const draft = useDraft(start.values, start.names);
  const { close, saved: saveDone } = useAskToClose(Object.keys(draft.changes()).length > 0, onClose);
  const [busy, setBusy] = useState(false);
  /** Counts the refused saves: the cursor goes to the first wrong field then, and stays where the person types otherwise. */
  const [refused, setRefused] = useState(0);
  const { record } = start;
  const together = useSaveTogether();

  const save = async (again: boolean): Promise<void> => {
    const missing = draft.problems(requiredOf(sections, describe, record === null, draft.values));
    if (Object.keys(missing).length) {
      setRefused((n) => n + 1);
      return draft.fail({ fields: missing, page: [], duplicate: false });
    }
    setBusy(true);
    try {
      const allowDuplicate = draft.errors.duplicate;
      const change = (values: RecordValues, at: string | undefined): Promise<RecordView> => crm.update(object, record!.id, { values, allowDuplicate, ...(at !== undefined && { lastModified: at }) });
      const at = record?.values['LastModifiedDate'];
      const met = record && together ? await together({ describe, object, id: record.id, before: record, wanted: draft.changes(), names: draft.names, save: change }) : undefined;
      if (met === null) return setBusy(false);
      const saved = met ? ('saved' in met ? met.saved : met.kept) : record
        ? await change(draft.changes(), typeof at === 'string' ? at : undefined)
        : await crm.create(object, { values: newValues(start.values, draft.values), allowDuplicate });
      saveDone();
      tell([{ object, id: saved.id }]);
      // The server gives no values of a private event that was made for, or given to, somebody else.
      const hidden = Object.keys(saved.values).length === 0;
      const name = saved.display[describe.nameField] ?? '';
      toast({ variant: 'success', hasLink: true, title: <>{describe.label} {name && <>&quot;<a href={links.record(object, saved.id)}>{name}</a>&quot;</>} was {mode === 'edit' ? 'saved' : 'created'}.</> });
      if (onSaved) onSaved(saved, name || describe.label);
      else if (again) onAgain();
      else {
        onClose();
        if (open && mode !== 'edit' && !hidden) go(links.record(object, saved.id));
      }
    } catch (error) {
      const onForm = sections.flatMap((s) => s.columns.flat()).flatMap(({ field: name }) => { const field = fieldNamed(describe, name ?? ''); return field ? partsOfField(field) : []; });
      draft.fail(errorsOf(error, new Set(onForm), describe));
      setRefused((n) => n + 1);
      setBusy(false);
    }
    return undefined;
  };

  const { errors } = draft;
  useEffect(() => {
    // A lookup can have opened a second one: only the window on top can be saved.
    if (refused) [...document.querySelectorAll('.dl-record-window')].at(-1)?.querySelector<HTMLElement>('[aria-invalid="true"], .slds-has-error input')?.focus();
  }, [refused]);

  return (
    <Modal title={title} size="record" requiredNote onClose={close} className="dl-record-window"
      footer={(
        <>
          <ErrorSummary errors={errors} describe={describe} />
          <Button onClick={close}>Cancel</Button>
          {!onSaved && !(mode === 'edit' && object === 'Lead') && <Button disabled={busy} onClick={() => void save(true)}>Save &amp; New</Button>}
          <Button variant="brand" disabled={busy} onClick={() => void save(false)}>Save</Button>
        </>
      )}>
      {errors.duplicate ? <InlineAlert variant="warning">{errors.page.join(' ')} Press Save again to keep it anyway.</InlineAlert> : errors.page.map((m) => <InlineAlert key={m} variant="error">{m}</InlineAlert>)}
      <LayoutForm describe={describe} sections={sections} draft={draft} record={record} />
    </Modal>
  );
}
