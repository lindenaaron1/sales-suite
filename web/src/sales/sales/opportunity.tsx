import { useEffect, useRef, useState } from 'react';
import type { RecordView } from '../../../../packages/platform/src/api.js';
import { flagOf, numberOf, textOf } from '../../../../packages/platform/src/page-engine/index.js';
import { useOnItsWay, useUnsaved } from '../../lib/unsaved';
import { Button, ButtonIcon, Card, cx, formatDate, StageArrows, Textarea, toIsoDate, useToast } from '../../ui';
import { isConflict, messageOf } from '../api/client';
import { fieldNamed, useChanges, useCrm, useLoad, useSession, useTellChanges } from '../api/context';
import { useLinks } from '../nav/context';
import { usePage, usePageRecord } from '../page/context';
import type { ComponentProps, DrawnComponent } from '../page/types';
import { useToday } from '../ui/today';
import { dueTasks } from './tasks';

function NotesBox({ component }: ComponentProps) {
  const crm = useCrm();
  const tell = useTellChanges();
  const { mode } = usePage();
  const record = usePageRecord();
  const field = textOf(component, 'fieldName');
  const stored = String(record.values[field] ?? '');
  const [saved, setSaved] = useState(stored);
  const [value, setValue] = useState(stored);
  const [state, setState] = useState<'idle' | 'typing' | 'saving'>('idle');
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  useUnsaved(value !== saved && state !== 'saving');
  useOnItsWay(state === 'saving');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  /** When the record last changed, as far as the words in the box go. */
  const at = useRef(record.values['LastModifiedDate']);
  // A change made elsewhere shows, but never over words that are being typed.
  useEffect(() => {
    const free = state === 'idle' && value === saved;
    if (free || stored === saved) at.current = record.values['LastModifiedDate'];
    if (!free) return;
    setSaved(stored);
    setValue(stored);
  }, [stored, record.values['LastModifiedDate']]); // eslint-disable-line react-hooks/exhaustive-deps
  const keep = (since: unknown): Promise<RecordView> => crm.update(record.object, record.id, { values: { [field]: value || null }, ...(typeof since === 'string' && { lastModified: since }) });
  const keepUnlessChanged = async (): Promise<RecordView> => {
    try {
      return await keep(at.current);
    } catch (e) {
      if (!isConflict(e)) throw e;
      // Another field may have changed, by an automation or in another window. Only other notes are in the way.
      const now = await crm.record(record.object, record.id, [field, 'LastModifiedDate']);
      if (String(now.values[field] ?? '') !== saved) throw new Error('they were changed somewhere else meanwhile. Copy your words, reload the page and add them again.');
      return keep(now.values['LastModifiedDate']);
    }
  };
  const save = async (): Promise<void> => {
    if (value === saved || state === 'saving' || mode === 'edit') return setState('idle');
    setState('saving');
    setError(null);
    try {
      at.current = (await keepUnlessChanged()).values['LastModifiedDate'];
      setSaved(value);
      tell([{ object: record.object, id: record.id }]);
    } catch (e) {
      const said = `Could not save the notes: ${messageOf(e)}`;
      setError(said);
      if (!alive.current) toast({ variant: 'error', title: said });
    }
    setState('idle');
    return undefined;
  };
  const said = error ?? (state === 'saving' ? 'Saving…' : value !== saved ? 'Not saved yet (saves when you click away)' : saved ? 'Saved' : '');
  const label = textOf(component, 'label');
  return (
    <div className="dl-box dl-notes">
      <div className="dl-box-head"><h2 className="dl-box-title">{label}</h2><span className="dl-state" role="status">{said}</span></div>
      <div onFocus={() => setState('typing')}>
        <Textarea look="notes" hideLabel label={label} rows={7} value={value} readOnly={!record.access.edit} placeholder={textOf(component, 'placeholder')} onChange={setValue} onBlur={() => void save()} />
      </div>
    </div>
  );
}

/** "Closed Won" is short enough as "Won" on an arrow that closes. */
const shortened = (label: string): string => label.replace(/^closed\s+(?=\S)/i, '');
/** The last arrow, which stands for every stage that closes. */
const CLOSED = '#closed';
function StagePath({ component }: ComponentProps) {
  const crm = useCrm();
  const tell = useTellChanges();
  const { describe } = usePage();
  const record = usePageRecord();
  const stored = String(record.values['StageName'] ?? '');
  const [stage, setStage] = useState(stored);
  const [asks, setAsks] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setStage(stored), [stored]);
  const move = async (to: string): Promise<void> => {
    setAsks(false);
    setError(null);
    if (to === stage || busy) return;
    setBusy(true);
    try {
      await crm.update(record.object, record.id, { values: { StageName: to } });
      setStage(to);
      tell([{ object: record.object, id: record.id }]);
    } catch (e) {
      setError(`Could not change the stage: ${messageOf(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const all = (fieldNamed(describe, 'StageName')?.picklist ?? []).filter((p) => p.active !== false || p.value === stage);
  const ends = all.filter((p) => p.closed);
  const end = ends.find((p) => p.value === stage);
  const stages = [...all.filter((p) => !p.closed).map((p) => ({ id: p.value, label: p.label })), ...(ends.length > 0 ? [{ id: CLOSED, label: end ? shortened(end.label) : ends.map((p) => shortened(p.label)).join(' / ') }] : [])];
  return (
    <div className="dl-stages">
      <StageArrows stages={stages} current={end ? CLOSED : stage} outcome={end ? (end.won ? 'won' : 'lost') : null} onPick={record.access.edit ? (id) => (id === CLOSED ? setAsks(true) : void move(id)) : undefined} />
      {asks && (
        <div className="dl-close-bar" role="group" aria-label="Close this opportunity">
          <span>{textOf(component, 'closeText')}</span>
          {ends.map((p) => <Button key={p.value} variant={p.won ? 'success' : 'destructive'} onClick={() => void move(p.value)}>{shortened(p.label)}</Button>)}
          <Button onClick={() => setAsks(false)}>Cancel</Button>
        </div>
      )}
      {error && <p className="dl-error" role="alert">{error}</p>}
    </div>
  );
}

function TaskList({ component }: ComponentProps) {
  const crm = useCrm();
  const { user } = useSession();
  const links = useLinks();
  const ahead = numberOf(component, 'daysAhead') ?? 0;
  const day = toIsoDate(useToday(user.timeZone));
  const tasks = useLoad(`${user.id}/${ahead}/${day}`, () => dueTasks(crm, user.id, ahead));
  useChanges([{ object: 'Task', id: '*' }, { object: 'Opportunity', id: '*' }], tasks.reload);
  const rows = tasks.data?.due ?? [];
  const shown = rows.slice(0, numberOf(component, 'rows') || rows.length);
  const today = tasks.data?.today ?? '';
  const upcoming = tasks.data?.upcoming ?? 0;
  return (
    <Card icon="standard:opportunity" title={`${textOf(component, 'title')} (${rows.length})`} actions={<ButtonIcon icon="utility:refresh" label="Refresh" variant="border-filled" onClick={tasks.reload} />}>
      <div className="dl-task-list">
        {shown.map((t) => (
          <a key={t.id} href={links.record('Opportunity', t.opportunityId)} className={cx('dl-task-row', t.due < today && 'dl-task-row_late')}>
            <span className="dl-task-row-date">{t.due === today ? 'Today' : formatDate(t.due)}</span><span className="dl-task-row-subject">{t.subject}</span>{flagOf(component, 'showOpportunity') && <span className="dl-task-row-name">{t.opportunity}</span>}
          </a>
        ))}
        {!rows.length && <p className="dl-none">{tasks.error ? `Could not load tasks: ${tasks.error}` : tasks.data ? textOf(component, 'noneText') : 'Loading…'}</p>}
        {rows.length > shown.length && <p className="dl-none dl-task-more">{rows.length - shown.length} more not shown here.</p>}
        {upcoming > 0 && flagOf(component, 'showUpcoming') && <p className="dl-none dl-task-more">{upcoming} more {upcoming === 1 ? 'is' : 'are'} coming up later.</p>}
      </div>
    </Card>
  );
}

export const OPPORTUNITY_COMPONENTS: readonly DrawnComponent[] = [
  { name: 'c:oppNotes', draw: NotesBox },
  { name: 'c:oppPath', draw: StagePath },
  { name: 'c:oppTaskList', draw: TaskList },
];
