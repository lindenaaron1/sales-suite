import { useCallback, useMemo, useRef, useState } from 'react';
import type { RecordView } from '../../../../packages/platform/src/api.js';
import type { RecordValues } from '../../../../packages/platform/src/contracts.js';
import { useUnsaved } from '../../lib/unsaved';
import { useCrm, useDescribe, useTellChanges } from '../api/context';
import { useSaveTogether } from '../record/conflict';
import { saveUnlessChanged } from '../record/unless-changed';
import { errorsOf, NO_ERRORS, useDraft, type Draft } from './draft';
import { answerable } from './LayoutForm';

/** The edit a record page is in, shared by every field on it. */
export interface RecordEdit {
  readonly can: boolean;
  readonly active: boolean;
  /** The field whose pencil was pressed: it gets the focus. */
  readonly first: string | null;
  readonly draft: Draft;
  readonly saving: boolean;
  readonly start: (field: string) => void;
  readonly cancel: () => void;
  readonly save: () => Promise<boolean>;
  /** Fields a page marks as required; gives back how to take them off again. */
  readonly require: (fields: readonly string[]) => () => void;
  /** Fields that stand open on the page now, so that a message about any other field goes to the top; gives back how to take them off again. */
  readonly draw: (fields: readonly string[]) => () => void;
}

type Counts = Map<string, number>;
function count(counts: Counts, fields: readonly string[]): () => void {
  for (const f of fields) counts.set(f, (counts.get(f) ?? 0) + 1);
  return () => {
    for (const f of fields) {
      const left = (counts.get(f) ?? 1) - 1;
      if (left > 0) counts.set(f, left);
      else counts.delete(f);
    }
  };
}

export function useRecordEdit(record: RecordView | null, enabled: boolean, onSaved: () => void): RecordEdit {
  const crm = useCrm();
  const tell = useTellChanges();
  const describe = useDescribe(record?.object);
  const together = useSaveTogether();
  const values: RecordValues = record?.values ?? {};
  const draft = useDraft(values, record?.display);
  /** The record when the edit began: a quick action or an automation can change it, and the page with it, before Save. */
  const [opened, setOpened] = useState<RecordValues>(values);
  const [openedNames, setOpenedNames] = useState(record?.display ?? {});
  const [first, setFirst] = useState<string | null>(null);
  const [active, setActive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [required] = useState<Counts>(() => new Map());
  const [drawn] = useState<Counts>(() => new Map());
  const can = enabled && record !== null && record.access.edit;
  useUnsaved(active && Object.keys(draft.changes()).length > 0);
  /**
   * The person's last save, and the record it was made on. Until the page has read the record again, a next edit starts from
   * what was saved: otherwise the person's own save would count as somebody else's change.
   */
  const last = useRef<{ readonly on: RecordView; readonly saved: RecordView } | null>(null);

  const start = useCallback((field: string) => {
    if (!can || !record) return;
    const saved = last.current?.on === record ? last.current.saved : null;
    const from = { ...record.values, ...saved?.values };
    const names = { ...record.display, ...saved?.display };
    draft.restart(from, names);
    setOpened(from);
    setOpenedNames(names);
    setFirst(field);
    setActive(true);
  }, [can, record, draft]);

  const cancel = useCallback(() => {
    setActive(false);
    draft.fail(NO_ERRORS);
  }, [draft]);

  const save = useCallback(async (): Promise<boolean> => {
    if (!record || saving) return false;
    const missing = draft.problems(describe ? answerable(required.keys(), describe, draft.values) : required.keys());
    if (Object.keys(missing).length) {
      draft.fail({ fields: missing, page: [], duplicate: false });
      return false;
    }
    const changes = draft.changes();
    if (!Object.keys(changes).length) {
      setActive(false);
      return true;
    }
    setSaving(true);
    try {
      const send = (now: RecordValues, lastModified: string | undefined): Promise<RecordView> => crm.update(record.object, record.id, { values: now, allowDuplicate: draft.errors.duplicate, ...(lastModified && { lastModified }) });
      const met = together
        ? await together({ describe, object: record.object, id: record.id, before: { values: opened, display: openedNames }, wanted: changes, names: draft.names, save: send })
        : { saved: await saveUnlessChanged(opened, changes, (lastModified) => send(changes, lastModified), (fields) => crm.record(record.object, record.id, fields)) };
      if (!met) return false;
      const saved = 'saved' in met ? met.saved : met.kept;
      last.current = { on: record, saved };
      setActive(false);
      tell([{ object: record.object, id: record.id }]);
      onSaved();
      return true;
    } catch (error) {
      draft.fail(errorsOf(error, new Set(drawn.keys())));
      return false;
    } finally {
      setSaving(false);
    }
  }, [record, opened, openedNames, together, saving, required, drawn, draft, crm, tell, onSaved, describe]);

  const require = useCallback((fields: readonly string[]) => count(required, fields), [required]);
  const draw = useCallback((fields: readonly string[]) => count(drawn, fields), [drawn]);

  return useMemo(() => ({ can, active, first, draft, saving, start, cancel, save, require, draw }), [can, active, first, draft, saving, start, cancel, save, require, draw]);
}
