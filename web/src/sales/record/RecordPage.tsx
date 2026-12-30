import { useEffect, useRef } from 'react';
import type { ResolvedPage } from '../../../../packages/platform/src/api.js';
import { Illustration } from '../../ui';
import { CrmError } from '../api/client';
import { useChanges, useGone, useCrm, useLoad, useNewDesigns, useObject } from '../api/context';
import { useNavigation } from '../nav/context';
import { PageRenderer } from '../page/PageRenderer';
import { usePageTitle } from '../shell/title';
import { PageStencil } from '../ui/Stencil';

/** A saved version of a page that is not active yet, asked for by the address (Builder only). */
export interface PagePreview { readonly page: string; readonly version?: number }

export interface RecordPageProps {
  readonly object: string;
  readonly id: string;
  /** Beside a list (Split View): the page's title stays the list's. */
  readonly inside?: boolean;
  readonly preview?: PagePreview | null;
  /** The record was there and is not any more: it was deleted while its page stood open. */
  readonly onGone?: () => void;
}

export function RecordPage({ object, id, inside = false, preview = null, onGone }: RecordPageProps) {
  const crm = useCrm();
  const def = useObject(object);
  const seen = useRef(false);
  const page = useLoad<ResolvedPage | { readonly gone: string }>(`${object}/${id}/${preview ? `${preview.page}@${preview.version ?? ''}` : ''}`, async () => {
    try {
      const found = await crm.page({ type: 'record', object, id }, preview);
      seen.current = true;
      return found;
    } catch (error) {
      // An answer of its own: after any other failure the page that is on the screen stays there.
      if (error instanceof CrmError && error.status === 404) return { gone: error.message };
      throw error;
    }
  });
  useChanges([{ object, id }], page.reload);
  useGone({ object, id }, onGone);
  useNewDesigns(page.reload);
  const setTitle = usePageTitle();
  const resolved = page.data && 'page' in page.data ? page.data : null;
  const gone = page.data && 'gone' in page.data ? page.data.gone : null;
  useEffect(() => { if (gone !== null && seen.current) onGone?.(); }, [gone, onGone]);
  const record = resolved?.record;
  const name = record ? record.display[def?.nameField ?? 'Name'] ?? '' : '';
  const design = resolved?.page.name ?? null;
  useEffect(() => {
    if (!inside) setTitle({ title: name || null, object: def?.name ?? null, page: design });
  }, [inside, setTitle, name, def, design]);
  // A converted lead's address leads to its contact. A lead converted while it is open stays: the
  // window that converted it opens the next page itself.
  const { links, go } = useNavigation();
  const opened = useRef<string | null>(null);
  const contact = object === 'Lead' && record?.values['IsConverted'] === true ? record.values['ConvertedContactId'] : null;
  useEffect(() => {
    if (!record || opened.current === record.id) return;
    opened.current = record.id;
    if (typeof contact === 'string' && !inside && !preview) go(links.record('Contact', contact), { replace: true });
  }, [record, contact, inside, preview, go, links]);
  const problem = gone ?? (resolved ? null : page.error);
  if (problem !== null) {
    return (
      <div className="slds-card dl-list-none">
        <Illustration picture="assistant" title="We can't show this page.">{problem}</Illustration>
      </div>
    );
  }
  return resolved ? <PageRenderer resolved={resolved} mode="run" onReload={page.reload} /> : <PageStencil />;
}
