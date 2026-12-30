import { useEffect, useRef, useState } from 'react';
import { useAskToClose } from '../../lib/unsaved';
import { Button, ButtonIcon, Popover } from '../../ui';
import type { DescribeView } from '../../../../packages/platform/src/api.js';
import { fieldNamed } from '../api/context';
import { useMaybePage } from '../page/context';
import type { DraftErrors } from './draft';
import type { RecordEdit } from './edit';

/**
 * The red round button of a refused save. The list of what is wrong opens when it is pressed: open by itself it could
 * cover the very field it speaks about. `says`: what belongs to no field stands beside the button, where nothing else on
 * the screen shows it.
 */
export function ErrorSummary({ errors, describe, says = false }: { readonly errors: DraftErrors; readonly describe: DescribeView | null; readonly says?: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  const fields = Object.keys(errors.fields);
  const any = fields.length > 0 || errors.page.length > 0;
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [errors]);
  if (!any) return null;
  return (
    <>
      <ButtonIcon ref={button} icon="utility:error" label="This could not be saved." variant="bare" size="large" className="dl-error-button" aria-expanded={open} onClick={() => setOpen((o) => !o)} />
      {says && errors.page.length > 0 && <span role="alert" className="dl-error-said">{errors.page.join(' ')}</span>}
      <Popover open={open} anchor={button} onClose={() => setOpen(false)} side="top" title="This could not be saved." trapFocus={false} className="dl-error-popover">
        {errors.page.map((m) => <p key={m}>{m}</p>)}
        {fields.length > 0 && <><p>Review the following fields</p><ul className="slds-list_dotted">{fields.map((f) => <li key={f}>{fieldNamed(describe, f)?.label ?? f}</li>)}</ul></>}
      </Popover>
    </>
  );
}

/** Cancel and Save at the foot of the page while its fields are open. */
export function EditFooter({ edit }: { readonly edit: RecordEdit }) {
  const describe = useMaybePage()?.describe ?? null;
  const { close } = useAskToClose(edit.active && Object.keys(edit.draft.changes()).length > 0, edit.cancel);
  const latest = useRef({ edit, close });
  latest.current = { edit, close };
  useEffect(() => {
    const press = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.defaultPrevented && !latest.current.edit.saving) latest.current.close();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        // A box for a date or a time hands on what was typed only when the cursor leaves it.
        const at = document.activeElement as HTMLElement | null;
        at?.blur();
        at?.focus();
        setTimeout(() => void latest.current.edit.save());
      }
    };
    document.addEventListener('keydown', press);
    return () => document.removeEventListener('keydown', press);
  }, []);
  return (
    <div className="dl-edit-footer" role="group" aria-label="Edit record">
      <ErrorSummary errors={edit.draft.errors} describe={describe} says />
      <Button onClick={close} disabled={edit.saving}>Cancel</Button>
      <Button variant="brand" onClick={() => void edit.save()} disabled={edit.saving}>Save</Button>
    </div>
  );
}
