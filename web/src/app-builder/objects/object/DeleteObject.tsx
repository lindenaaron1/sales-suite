import { useState } from 'react';
import type { ObjectDeleteCheck } from '../../../../../packages/platform/src/api';
import { Button, Checkbox, InlineAlert, Modal, Spinner, useToast } from '../../../ui';
import type { BuilderApi } from '../../api/client';
import { ERASED_LATER, KINDS } from '../../designs/names';
import { UsesList, useRequest } from '../../designs/windows';
import type { Design } from '../../engine';
import { useApi, useLoad, useReloadSession } from '../../frame/context';
import { DeletedList, ERASE_OBJECT } from '../DeletedList';

type Named = Pick<Design, 'name' | 'label'>;

export const objectDeleteCheck = (api: BuilderApi, object: string): Promise<ObjectDeleteCheck> => api.call('POST', `/builder/objects/${encodeURIComponent(object)}/delete-check`, {});

const NAMED = 8;
/** "Fields (3): Opens, Room, Size". A private list view of another person is only counted. */
function named(labels: readonly string[], count: number): string {
  const shown = labels.slice(0, NAMED);
  const more = count - shown.length;
  return [...shown, ...(more > 0 ? [shown.length > 0 ? `and ${more} more` : `${more} of other people`] : [])].join(', ');
}

/** Everything that leaves with the object. */
export function WhatGoes({ object, check }: { readonly object: Named; readonly check: ObjectDeleteCheck }) {
  const { records, goes, apps } = check;
  return (
    <>
      <p>Deleting "{object.label}" also deletes:</p>
      <ul className="lb-uses">
        <li><strong>{records === 0 ? 'No records' : records === 1 ? '1 record' : `${records.toLocaleString('en-US')} records`}</strong>{records > 0 ? ', with their history, and their links to tasks, events, notes and files' : ''}</li>
        {goes.map(({ kind, count, labels }) => <li key={kind}><strong>{count === 1 ? KINDS[kind].one : KINDS[kind].many} ({count})</strong>: <span className="lb-weak">{named(labels, count)}</span></li>)}
      </ul>
      {apps.length > 0 ? <p>Its tab leaves the navigation of {apps.map((a) => `"${a}"`).join(', ')}.</p> : null}
      <p>For 15 days you can bring it all back with Deleted Objects under Objects and Fields. After that it is erased, and can't be brought back.</p>
    </>
  );
}

/** Why the object can't go: a fixed reason, or the list of what uses it. */
export function WhatStops({ object, check: { refused, uses }, onLeave, onTaken }: { readonly object: Named; readonly check: ObjectDeleteCheck; readonly onLeave: () => void; readonly onTaken?: () => void }) {
  if (refused) return <InlineAlert variant="warning">{refused}</InlineAlert>;
  return (
    <>
      <InlineAlert variant="warning">"{object.label}" is used, so it can't be deleted. Remove it first from:</InlineAlert>
      <UsesList uses={uses} onLeave={onLeave} taking={onTaken && { target: { kind: 'object', ...object }, onTaken }} />
    </>
  );
}

export interface DeleteObjectWindowProps {
  readonly object: Named;
  readonly onClose: () => void;
  readonly onDone: () => void;
}
/** Says what stops the deletion, or what goes with the object, and asks for a tick. */
export function DeleteObjectWindow({ object, onClose, onDone }: DeleteObjectWindowProps) {
  const api = useApi();
  const toast = useToast();
  const reloadSession = useReloadSession();
  const { data: check, error: failed, reload } = useLoad(`delete object ${object.name}`, () => objectDeleteCheck(api, object.name));
  const [sure, setSure] = useState(false);
  const { busy, error, run } = useRequest();
  if (check && (check.refused || check.uses.length > 0)) {
    return <Modal title="Delete Custom Object" size="medium" onClose={onClose} footer={<Button variant="brand" onClick={onClose}>OK</Button>}><WhatStops object={object} check={check} onLeave={onClose} onTaken={reload} /></Modal>;
  }
  const remove = (): void => void run(async () => {
    await api.remove({ kind: 'object', name: object.name });
    toast({ variant: 'success', title: `The object "${object.label}" was deleted.`, message: 'It stays under Deleted Objects for 15 days, with its records.' });
    onDone();
    await reloadSession();
  });
  return (
    <Modal title="Delete Custom Object" size="medium" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="destructive" disabled={busy || !check || !sure} onClick={remove}>Delete</Button></>}>
      {failed ?? error ? <InlineAlert variant="error">{failed ?? error}</InlineAlert> : null}
      {check ? <><WhatGoes object={object} check={check} /><Checkbox label="Yes, I want to delete the custom object." checked={sure} onChange={setSure} /></> : failed ? null : <Spinner size="small" label="Looking where it is used" />}
    </Modal>
  );
}

/** The button and its window. `onChange`: an object came back. */
export function DeletedObjects({ onChange }: { readonly onChange: () => void }) {
  const reloadSession = useReloadSession();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Deleted Objects</Button>
      {open ? (
        <DeletedList title="Deleted Objects" intro={`Deleted objects are kept with their records and everything that was deleted with them. ${ERASED_LATER}`} empty="No deleted objects." query="kind=object"
          onChange={() => { onChange(); void reloadSession(); }} onClose={() => setOpen(false)}
          erase={{ title: 'Erase Custom Object', question: ERASE_OBJECT }}
          said={{ back: (label) => `The object "${label}" is back, with its records.`, backMore: 'Add its tab again to the apps where you want to see it.', erased: (label) => `The object "${label}" was erased.` }} />
      ) : null}
    </>
  );
}
