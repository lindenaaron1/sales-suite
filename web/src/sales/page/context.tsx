import { createContext, useContext } from 'react';
import type { DescribeView, RecordView, ResolvedPage } from '../../../../packages/platform/src/api.js';
import type { PageBody } from '../../../../packages/platform/src/contracts.js';
import type { VisibilityContext } from '../../../../packages/platform/src/page-engine/index.js';
import type { RecordEdit } from '../fields/edit';
import type { ComponentRegistry, PageEditHooks } from './types';

/** What every component on a page can ask for. */
export interface PageScope {
  readonly resolved: ResolvedPage;
  readonly body: PageBody;
  readonly mode: 'run' | 'edit';
  readonly hooks: PageEditHooks;
  readonly registry: ComponentRegistry;
  /** The page's object, on a record page. */
  readonly object: string | null;
  readonly describe: DescribeView | null;
  /** The record shown; made-up values on a canvas without one; null on a home or app page. */
  readonly record: RecordView | null;
  readonly made: boolean;
  readonly visibility: VisibilityContext;
  /** The one edit the whole page shares: a pencil anywhere opens every field, and one Save keeps them all. */
  readonly edit: RecordEdit;
  readonly reload: () => void;
}

export const PageContext = createContext<PageScope | null>(null);

export function usePage(): PageScope {
  const page = useContext(PageContext);
  if (!page) throw new Error('A component of a page was drawn outside PageRenderer.');
  return page;
}

/** For parts that also stand outside a page (a list, a window). */
export const useMaybePage = (): PageScope | null => useContext(PageContext);

/** The record of a component that only makes sense on a record page. */
export function usePageRecord(): RecordView {
  const { record } = usePage();
  if (!record) throw new Error('This component needs a record.');
  return record;
}
