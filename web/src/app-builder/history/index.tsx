import { useEffect, useRef, useState } from 'react';
import { useDesignChanges } from '../../lib/design-changes';
import { Button, Card, Combobox, ConfirmModal, DatePicker, Illustration, InlineAlert, ListHeader, Spinner, useToast } from '../../ui';
import type { HistoryEntry, HistoryQuery } from '../api/client';
import { messageOf } from '../api/client';
import { KINDS, openPath } from '../designs/names';
import { useNeeds } from '../designs/needs';
import { useRequest } from '../designs/windows';
import type { DesignKind } from '../engine';
import { useApi, useMoment, usePersonName } from '../frame/context';
import { Frame } from '../frame/Frame';
import { useGo } from '../frame/leave';

const KIND_OPTIONS = Object.entries(KINDS).map(([value, k]) => ({ value, label: k.many })).sort((a, b) => a.label.localeCompare(b.label));

interface Feed {
  readonly entries: readonly HistoryEntry[];
  readonly more: string | null;
  readonly busy: boolean;
  readonly error: string | null;
}
const NOTHING: Feed = { entries: [], more: null, busy: true, error: null };

/** Every change of every design: who, when, what it was before and after, and a way back. */
export default function History() {
  const api = useApi();
  const [query, setQuery] = useState<HistoryQuery>({});
  const [feed, setFeed] = useState<Feed>(NOTHING);
  const [asked, setAsked] = useState<HistoryEntry | null>(null);
  const turn = useRef(0);

  const load = async (from: Feed | null): Promise<void> => {
    const mine = ++turn.current;
    setFeed((f) => ({ ...f, busy: true, error: null }));
    try {
      const answer = await api.history({ ...query, before: from?.more ?? null });
      if (mine === turn.current) setFeed({ entries: [...(from?.entries ?? []), ...answer.entries], more: answer.more, busy: false, error: null });
    } catch (e) {
      if (mine === turn.current) setFeed((f) => ({ ...f, busy: false, error: messageOf(e) }));
    }
  };
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => { void latest.current(null); }, [query]);

  // Not while older ones were loaded below: the list would jump back.
  const older = useRef(false);
  useDesignChanges(() => { if (!older.current) void load(null); });

  const set = (change: HistoryQuery): void => setQuery((q) => ({ ...q, ...change }));
  const filtered = Object.values(query).some(Boolean);
  return (
    <Frame section="history">
      <Card flush className="lb-list">
        <ListHeader icon="standard:record_update" objectLabel="App Builder" title="History" status="Every change, newest first" />
        <div className="lb-filters">
          <Combobox label="Kind" options={KIND_OPTIONS} searchable noneOption="All" placeholder="All" value={query.kind ?? null} onChange={(v) => set({ kind: v as DesignKind | null })} />
          <DatePicker label="From" value={query.from ?? null} onChange={(v) => set({ from: v })} />
          <DatePicker label="To" value={query.to ?? null} onChange={(v) => set({ to: v })} />
          {filtered ? <Button variant="base" onClick={() => setQuery({})}>Clear All Filters</Button> : null}
        </div>
        {feed.error ? <div className="lb-intro"><InlineAlert variant="error">{feed.error}</InlineAlert></div> : null}
        <ol className="lb-history" aria-busy={feed.busy}>{feed.entries.map((e) => <Entry key={e.id} entry={e} onRestore={() => setAsked(e)} />)}</ol>
        {!feed.busy && !feed.error && feed.entries.length === 0 ? <Illustration picture="none" title="No changes to show.">{filtered ? 'Change the filters to see more.' : undefined}</Illustration> : null}
        {feed.busy ? <div className="lb-wait"><Spinner size="small" /></div> : null}
        {feed.more && !feed.busy ? <div className="lb-intro"><Button onClick={() => { older.current = true; void load(feed); }}>Show More</Button></div> : null}
      </Card>
      {asked ? <RestoreWindow entry={asked} onClose={() => setAsked(null)} onDone={() => { setAsked(null); void load(null); }} /> : null}
    </Frame>
  );
}

const SHOWN = 6;
/** A value longer than this would push the other changes off the screen. */
const LONG = 300;

/** One value before or after a change. A whole part of a design, written as data, and a very long text are folded in. */
export function Value({ text }: { readonly text: string }) {
  const isData = /^\s*(\{\s*"|\[\s*[{"[])/.test(text);
  if (!isData && text.length <= LONG) return <>{text}</>;
  return <details className="lb-history-value"><summary>{isData ? 'Show details' : `${text.slice(0, 80).trimEnd()}...`}</summary><pre>{isData ? laidOut(text) : text}</pre></details>;
}

function laidOut(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function Entry({ entry, onRestore }: { readonly entry: HistoryEntry; readonly onRestore: () => void }) {
  const person = usePersonName();
  const moment = useMoment();
  const go = useGo();
  const [all, setAll] = useState(false);
  const path = openPath(entry.ref);
  const changes = all ? entry.changes : entry.changes.slice(0, SHOWN);
  return (
    <li>
      <div className="lb-history-head">
        <div>
          <span className="lb-weak">{KINDS[entry.ref.kind].one}</span> {path ? <a href={path} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); go(path); }}>{entry.label}</a> : <strong>{entry.label}</strong>}
          <p>{entry.summary}</p>
          <p className="lb-weak">{person(entry.by)}{entry.throughAi ? ' through AI' : ''}, {moment(entry.at)}</p>
        </div>
        {entry.canRestore ? <Button onClick={onRestore} aria-label={`Restore ${entry.label} as of ${moment(entry.at)}`}>Restore</Button> : null}
      </div>
      {entry.changes.length ? (
        <table className="lb-table">
          <caption className="slds-assistive-text">What changed in {entry.label}</caption>
          <thead><tr><th scope="col">What</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
          <tbody>{changes.map((c, i) => <tr key={i}><th scope="row">{c.what}</th><td>{c.before === null ? <span className="lb-weak">Nothing</span> : <Value text={c.before} />}</td><td>{c.after === null ? <span className="lb-weak">Removed</span> : <Value text={c.after} />}</td></tr>)}</tbody>
        </table>
      ) : null}
      {entry.changes.length > SHOWN && !all ? <Button variant="base" onClick={() => setAll(true)}>Show {entry.changes.length - SHOWN} more</Button> : null}
    </li>
  );
}

function RestoreWindow({ entry, onClose, onDone }: { readonly entry: HistoryEntry; readonly onClose: () => void; readonly onDone: () => void }) {
  const api = useApi();
  const toast = useToast();
  const moment = useMoment();
  const { busy, error, run } = useRequest();
  const { guard, question } = useNeeds('Restore Anyway');
  const restore = (): void => void run(async () => {
    const back = await guard((confirmed) => api.historyRestore(entry.id, confirmed));
    if (!back) return;
    toast({ variant: 'success', title: `"${entry.label}" was restored.`, message: back.note });
    onDone();
  });
  return question ?? (
    <ConfirmModal title={`Restore ${KINDS[entry.ref.kind].one}`} confirmLabel="Restore" busy={busy} onCancel={onClose} onConfirm={restore}>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      <p>{entry.wasDeleted ? <>"{entry.label}" comes back from the bin, as it was when it was deleted.</> : <>"{entry.label}" goes back to how it was on {moment(entry.at)}. That is saved as a new version, so nothing in between is lost.</>}</p>
    </ConfirmModal>
  );
}
