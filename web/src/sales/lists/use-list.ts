import { useCallback, useEffect, useRef, useState } from 'react';
import type { ListResult, RecordView } from '../../../../packages/platform/src/api.js';
import type { FilterItem, SortItem } from '../../../../packages/platform/src/contracts.js';
import { CrmError, messageOf } from '../api/client';
import { useChanges, useCrm } from '../api/context';

export interface OpenList {
  /** The list itself with its columns and buttons; null until the first answer. */
  readonly result: ListResult | null;
  readonly records: readonly RecordView[];
  readonly total: number | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly sort: readonly SortItem[];
  readonly search: string;
  readonly updated: number;
  readonly setSort: (sort: readonly SortItem[]) => void;
  readonly setSearch: (text: string) => void;
  readonly more: () => void;
  readonly reload: () => void;
}

/** The order in which this person left the list. */
interface KeptSort { readonly start: readonly SortItem[]; readonly onChange: (sort: readonly SortItem[]) => void }

const NONE: readonly FilterItem[] = [];
/** One list view with its rows, page after page as the person scrolls. A changed record loads the rows on the screen again. */
export function useList(object: string, name: string | null, pageSize = 50, keptSort?: KeptSort, filters = NONE): OpenList {
  const crm = useCrm();
  const key = `${object}/${name}`;
  const [asked, setAsked] = useState<{ readonly key: string; readonly sort: readonly SortItem[]; readonly search: string }>({ key, sort: keptSort?.start ?? [], search: '' });
  const keepSort = useRef(keptSort?.onChange);
  keepSort.current = keptSort?.onChange;
  const visit = asked.key === key ? asked : { key, sort: [], search: '' };
  const [state, setState] = useState<{ readonly key: string; readonly result: ListResult | null; readonly records: readonly RecordView[]; readonly error: string | null; readonly updated: number }>({ key: '', result: null, records: [], error: null, updated: Date.now() });
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const now = useRef({ visit, state, busy, filters });
  now.current = { visit, state, busy, filters };
  const load = useCallback(async (how: 'first' | 'more' | 'again') => {
    if (name === null) return;
    const { visit: v, state: s, busy: waiting, filters: on } = now.current;
    const had = s.key === v.key ? s.records : [];
    if (how === 'more' && (waiting || !s.result || had.length >= (s.result.total ?? Infinity))) return;
    const mine = ++turn.current;
    setBusy(true);
    try {
      const result = await crm.listQuery(object, name, { sort: v.sort, search: v.search, ...(on.length > 0 && { filters: on }), offset: how === 'more' ? had.length : 0, limit: how === 'again' ? Math.min(2000, Math.max(pageSize, had.length)) : pageSize });
      if (mine !== turn.current) return;
      setState({ key: v.key, result, error: null, updated: Date.now(), records: how === 'more' ? [...had, ...result.records.filter((r) => !had.some((h) => h.id === r.id))] : result.records });
    } catch (error) {
      if (mine === turn.current && how === 'first' && v.sort.length > 0 && s.key !== v.key && error instanceof CrmError && error.status === 400) {
        // The column of a kept order may be gone, and the list has to open all the same.
        keepSort.current?.([]);
        setAsked({ ...v, sort: [] });
        return;
      }
      if (mine === turn.current) setState((x) => ({ ...x, key: v.key, error: messageOf(error), ...(x.key !== v.key && { result: null, records: [] }) }));
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  }, [crm, object, name, pageSize]);
  const { search } = visit;
  const sort = JSON.stringify(visit.sort);
  const narrowed = JSON.stringify(filters);
  useEffect(() => { void load('first'); }, [load, search, sort, narrowed]);
  useChanges([{ object, id: '*' }], () => void load('again'));
  const own = state.key === key;
  return {
    result: own ? state.result : null, records: own ? state.records : [], total: own ? state.result?.total ?? null : null, error: own ? state.error : null, loading: busy, sort: visit.sort, search, updated: state.updated,
    setSort: (next) => { setAsked({ ...visit, sort: next }); keepSort.current?.(next); }, setSearch: (text) => setAsked({ ...visit, search: text }),
    more: useCallback(() => void load('more'), [load]), reload: useCallback(() => void load('again'), [load]),
  };
}
