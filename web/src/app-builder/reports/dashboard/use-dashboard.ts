import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf } from '../../../sales/api/client';
import { useLoad } from '../../../sales/api/context';
import { useToast } from '../../../ui';
import { useReportApi, type DashboardResult } from '../api';
import { isOld } from './ago';

export interface OpenDashboard {
  readonly data: DashboardResult | null;
  readonly error: string | null;
  readonly loading: boolean;
  /** New numbers are on their way. */
  readonly busy: boolean;
  readonly refresh: () => Promise<void>;
  /** Asks again after an error. */
  readonly reload: () => void;
}
const NONE: readonly (number | null)[] = [];

/** A dashboard with its numbers. The kept ones show at once; when they are not of this minute, new ones follow by themselves, once. */
export function useDashboard(name: string, filters: readonly (number | null)[] = NONE): OpenDashboard {
  const api = useReportApi();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const key = `dashboard ${name} ${filters.join(',')}`;
  const { data, error, loading, set, reload } = useLoad(key, () => api.dashboard(name, { filters }));
  /** The question now on the screen: an answer to an earlier one, with other filters, is dropped. */
  const now = useRef({ key, filters });
  now.current = { key, filters };
  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const next = await api.refresh(name, { filters: now.current.filters });
      if (now.current.key === key) set(next);
    } catch (e) {
      if (now.current.key === key) toast({ variant: 'error', title: messageOf(e) });
    }
    setBusy(false);
  }, [api, name, key, set, toast]);
  const done = useRef<string | null>(null);
  const asOf = data?.asOf ?? null;
  useEffect(() => {
    if (asOf === null || done.current === key) return;
    done.current = key;
    if (isOld(asOf)) void refresh();
  }, [asOf, key, refresh]);
  return { data, error, loading, busy, refresh, reload };
}
