import { useCallback, useEffect, useRef, useState } from 'react';
import type { RecordView } from '../../../../packages/platform/src/api.js';
import type { FilterItem, SortItem } from '../../../../packages/platform/src/contracts.js';
import { messageOf } from '../api/client';
import { useCrm } from '../api/context';

export const METRICS = ['total', 'noActivity', 'idle', 'noUpcoming', 'overdue', 'dueToday', 'upcoming'] as const;
export type Metric = (typeof METRICS)[number];
export type Row = RecordView & { readonly important: boolean; readonly lastActivity: string | null };
interface Answer { readonly counts: Readonly<Record<Metric, number>>; readonly total: number; readonly records: readonly Row[] }

export interface Asked {
  readonly created: string;
  /** Null for everyone. */
  readonly ownerId: string | null;
  readonly important: boolean;
  readonly metric: Metric;
  readonly filters: readonly FilterItem[];
  readonly sort: readonly SortItem[];
}
export interface View {
  readonly counts: Answer['counts'] | null;
  readonly total: number;
  readonly rows: readonly Row[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly reload: () => void;
  readonly more: () => void;
  readonly mark: (row: Row) => Promise<void>;
}

export function useView(object: string, asked: Asked): View {
  const { send } = useCrm();
  const [state, setState] = useState<{ readonly answer: Answer | null; readonly loading: boolean; readonly error: string | null }>({ answer: null, loading: true, error: null });
  const key = JSON.stringify(asked);
  const turn = useRef(0);
  const now = useRef(state);
  now.current = state;
  const load = useCallback(async (offset: number) => {
    const mine = ++turn.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const answer = (await send({ method: 'POST', path: `/intelligence/${object}/query`, body: { ...(JSON.parse(key) as Asked), offset }, repeatable: true })).data as Answer;
      if (mine === turn.current) setState((s) => ({ loading: false, error: null, answer: offset ? { ...answer, records: [...s.answer?.records ?? [], ...answer.records] } : answer }));
    } catch (error) {
      if (mine === turn.current) setState((s) => ({ ...s, loading: false, error: messageOf(error) }));
    }
  }, [send, object, key]);
  useEffect(() => { void load(0); }, [load]);
  const reload = useCallback(() => void load(0), [load]);
  const more = useCallback(() => {
    const { answer, loading } = now.current;
    if (!loading && answer && answer.records.length < answer.total) void load(answer.records.length);
  }, [load]);
  const mark = async (row: Row): Promise<void> => {
    await send({ method: 'PUT', path: `/intelligence/${object}/${row.id}/important`, body: { important: !row.important } });
    setState((s) => (s.answer ? { ...s, answer: { ...s.answer, records: s.answer.records.map((r) => (r.id === row.id ? { ...r, important: !row.important } : r)) } } : s));
  };
  return { counts: state.answer?.counts ?? null, total: state.answer?.total ?? 0, rows: state.answer?.records ?? [], loading: state.loading, error: state.error, reload, more, mark };
}
