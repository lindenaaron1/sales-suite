import { Button, InlineAlert, useToast } from '../../ui';
import type { DesignUse } from '../api/client';
import type { DesignRef } from '../engine';
import { useApi } from '../frame/context';
import { useNeeds } from './needs';
import { useRequest } from './request';

/** What the list is about, and what to do after it was taken out somewhere. */
export interface Taking {
  readonly target: DesignRef & { readonly label: string };
  readonly onTaken: () => void;
}

/** "Remove it from here" beside a line, or why that can't be done with a button. */
export function TakeOut({ use, taking: { target, onTaken } }: { readonly use: DesignUse; readonly taking: Taking }) {
  const api = useApi();
  const toast = useToast();
  const { busy, error, run } = useRequest();
  const { guard, question } = useNeeds('Remove Anyway');
  const { takeOut } = use;
  if (!takeOut) return use.stays ? <p className="lb-weak">{use.stays}</p> : null;
  const take = (): void => void run(async () => {
    if (await guard((confirmed) => api.takeOut(target, takeOut, confirmed)) === null) return;
    toast({ variant: 'success', title: `"${target.label}" was removed from "${use.label ?? use.name}".`, message: 'The version before is kept under History.' });
    onTaken();
  });
  return (
    <>
      {' '}<Button variant="base" disabled={busy} aria-label={`Remove it from ${use.label ?? use.name}`} onClick={take}>Remove it from here</Button>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      {question}
    </>
  );
}
