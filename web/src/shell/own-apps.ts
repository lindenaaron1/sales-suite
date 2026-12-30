import { useEffect, useMemo, useState } from 'react';
import { API_BASE, type OwnAppView } from '../../../packages/platform/src/api.js';
import { onOwnApps } from '../lib/own-apps-changed';
import { useTeam } from '../team/store';

/** An app as the strip at the left shows it. Without an icon it shows the first letters of its name. */
export type OwnApp = Pick<OwnAppView, 'id' | 'name' | 'label'> & { readonly icon?: string | null; readonly color?: string | null };
export interface StripApps {
  /** The App Builder is there for this person. */
  readonly builder: boolean;
  /** The name, icon and color of the app the program comes with. A person can change them like those of any app. Null: it isn't switched on for this person. */
  readonly sales: Pick<OwnApp, 'label' | 'icon' | 'color'> | null;
  readonly own: readonly Omit<OwnApp, 'id'>[];
}

const SALES = { label: 'Sales', icon: 'utility:moneybag', color: '#0B827C' };
const USUAL: StripApps = { builder: true, sales: SALES, own: [] };
const NONE: StripApps = { builder: false, sales: null, own: [] };
/** The last answer, so that the strip doesn't empty itself with every change of app. */
let last: StripApps = USUAL;

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
async function ask<T>(path: string, signal: AbortSignal): Promise<T | null> {
  const res = await fetch(`${API_BASE}${path}`, { cache: 'no-store', signal, headers: { accept: 'application/json' } });
  return res.ok ? (await res.json()) as T : null;
}

/**
 * The apps of the strip: Sales, and those built in the App Builder that are switched on. When the server can't be reached
 * the strip keeps what it knew. In a team each person has their own apps, and they stand in the session.
 */
export function useStripApps(): StripApps {
  const { state, me } = useTeam();
  const solo = state === null || state.mode === 'solo';
  const [apps, setApps] = useState(last);
  const [turn, setTurn] = useState(0);
  useEffect(() => onOwnApps(() => setTurn((t) => t + 1)), []);
  useEffect(() => {
    if (!solo) return undefined;
    const gone = new AbortController();
    void Promise.all([
      ask<{ readonly label: string; readonly body: Readonly<Record<string, unknown>> }>('/builder/designs/app/Sales', gone.signal),
      ask<readonly OwnApp[]>('/apps/own', gone.signal),
    ]).then(([sales, own]) => {
      if (gone.signal.aborted) return;
      last = { builder: true, sales: sales ? { label: sales.label, icon: text(sales.body['icon']), color: text(sales.body['color']) } : last.sales, own: own ?? last.own };
      setApps(last);
    }).catch(() => undefined);
    return () => gone.abort();
  }, [turn, solo]);
  const mine = useMemo<StripApps>(() => (me === null ? NONE : {
    builder: me.can.builder,
    sales: me.can.sales ? me.apps.find((a) => a.name === 'Sales') ?? SALES : null,
    own: me.apps.filter((a) => a.own),
  }), [me]);
  return solo ? apps : mine;
}
