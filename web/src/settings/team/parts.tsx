import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { SessionRow } from '../../../../packages/platform/src/team-api.js';
import { messageOf } from '../../sales/api/client';
import { useServerBack } from '../../lib/design-changes';
import { Badge, Button, formatDateTime, Illustration, InlineAlert, Spinner, useArea } from '../../ui';

export interface Asked<T> { readonly data: T | null; readonly error: string | null; readonly reload: () => void; readonly set: (data: T) => void }
/** Asks once when the page opens, and again when `reload` is called or the program answers again. */
export function useAsk<T>(ask: () => Promise<T>): Asked<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(ask);
  latest.current = ask;
  const turn = useRef(0);
  const reload = useCallback(() => {
    const mine = ++turn.current;
    latest.current().then((next) => { if (mine === turn.current) { setData(next); setError(null); } }, (e: unknown) => { if (mine === turn.current) setError(messageOf(e)); });
  }, []);
  useEffect(() => { reload(); return () => { turn.current += 1; }; }, [reload]);
  useServerBack(() => { if (error !== null) reload(); });
  // An answer that is still on its way is older than what was just saved.
  const set = useCallback((next: T) => { turn.current += 1; setData(next); setError(null); }, []);
  return { data, error, reload, set };
}

/** What stands in the place of a page until its answer is there. */
export function Waiting({ of }: { readonly of: Pick<Asked<unknown>, 'error' | 'reload'> }): ReactNode {
  return of.error ? <InlineAlert variant="error">{of.error} <Button variant="base" onClick={of.reload}>Try again</Button></InlineAlert> : <div className="st-wait"><Spinner /></div>;
}

/** The person thought better of it: nothing was done, and nothing went wrong. */
export class NotDone extends Error {}

/** One thing at a time that is saved, and what went wrong with it. */
export function useSaving(): { readonly busy: boolean; readonly error: string | null; readonly say: (error: string | null) => void; readonly save: <T>(work: () => Promise<T>) => Promise<{ readonly done: T } | null> } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = useCallback(async <T,>(work: () => Promise<T>): Promise<{ readonly done: T } | null> => {
    setBusy(true);
    try {
      const done = await work();
      setError(null);
      return { done };
    } catch (e) {
      setError(e instanceof NotDone ? null : messageOf(e));
      return null;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, say: setError, save };
}

/** Where somebody is signed in. With `onEnd`, for one's own, each has a button that ends it. */
export function SessionTable({ rows, busy, onEnd }: { readonly rows: readonly SessionRow[]; readonly busy?: boolean; readonly onEnd?: (row: SessionRow) => void }) {
  const { timeZone } = useArea();
  if (rows.length === 0) return <Illustration picture="none" title="Not signed in anywhere." />;
  return (
    <div className="st-scroll">
      <table className="st-table">
        <thead><tr><th scope="col">Where</th><th scope="col">Address</th><th scope="col">Since</th><th scope="col">Last seen</th>{onEnd ? <th scope="col"><span className="slds-assistive-text">End</span></th> : null}</tr></thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.id}>
              <th scope="row">{s.device} {s.current ? <Badge tone="success">This one</Badge> : null}</th>
              <td>{s.address}</td>
              <td>{formatDateTime(s.startedAt, timeZone)}</td>
              <td>{formatDateTime(s.lastSeenAt, timeZone)}</td>
              {onEnd ? <td className="st-end">{s.current ? null : <Button disabled={busy} aria-label={`End: ${s.device}, since ${formatDateTime(s.startedAt, timeZone)}`} onClick={() => onEnd(s)}>End</Button>}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Which apps the program has, for ticks: the App Builder, Sales, and those made here. */
export interface AppChoice { readonly value: string; readonly label: string }
export const BUILDER_APP = 'App_Builder';
