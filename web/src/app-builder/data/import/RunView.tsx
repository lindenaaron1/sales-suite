import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSession, useTellChanges } from '../../../sales/api/context';
import { Badge, Button, ConfirmModal, Illustration, InlineAlert, inSentence, ProgressBar, ProgressIndicator, Spinner } from '../../../ui';
import { useRequest } from '../../designs/windows';
import { useMoment } from '../../frame/context';
import { useDataApi, type ImportView } from '../api';
import { usePolled } from '../poll';
import { count, hasResults, importedObject, importStatus, isBusy, isOpen, lasted, many, modeWords } from '../words';
import { Counts, Facts, Problems, ResultsButton } from './parts';
import '../data.css';

const STAGES = [{ id: 'backing-up', label: 'Back up and read back' }, { id: 'running', label: 'Import' }, { id: 'done', label: 'Finished' }] as const;

export interface ImportRunProps {
  readonly id: string;
  /** The name for a user's id. Only the Builder knows everybody's. */
  readonly personName?: (id: string) => string;
  /** More buttons, such as "Import Another File". */
  readonly actions?: ReactNode;
  /** The import has not started yet: called by itself, for the wizard to go on with it. */
  readonly onOpen?: (view: ImportView) => void;
}

/** One import: how far it is, what became of its rows, the results file and the way back. */
export function ImportRun({ id, personName, actions, onOpen }: ImportRunProps) {
  const api = useDataApi();
  const { objects, user } = useSession();
  const tell = useTellChanges();
  const moment = useMoment();
  const loaded = usePolled(`import ${id}`, () => api.import(id), isBusy);
  const [asked, setAsked] = useState(false);
  const { busy, error, run } = useRequest();
  const view = loaded.data;

  // Lists and records on the screen are old once an import or its undo has ended.
  const before = useRef<ImportView['status'] | null>(null);
  useEffect(() => {
    if (!view) return;
    const ended = (before.current === 'running' || before.current === 'undoing' || before.current === 'backing-up') && !isBusy(view);
    before.current = view.status;
    if (ended && view.plan) tell([{ object: view.plan.object, id: '*' }]);
  }, [view, tell]);

  const isWaiting = view !== null && isOpen(view) && (view.status !== 'previewed' || !view.startedAt);
  const open = useRef(onOpen);
  open.current = onOpen;
  useEffect(() => { if (isWaiting) open.current?.(view); }, [isWaiting, view]);

  if (!view) return loaded.error ? <Illustration picture="none" title="This import could not be opened." action={<Button onClick={loaded.reload}>Try again</Button>}>{loaded.error}</Illustration> : <div className="dt-wait"><Spinner /></div>;
  const { plan, counts, status } = view;
  const object = objects.find((o) => o.name === plan?.object);
  const runner = view.runBy ?? view.createdBy;
  const words = importStatus(view);
  const working = status === 'backing-up' || status === 'running';
  const act = (work: () => Promise<ImportView>): void => void run(async () => { loaded.set(await work()); setAsked(false); });
  const name = (who: string): string => personName?.(who) ?? (who === user.id ? user.name : who);
  return (
    <div className="dt-body">
      <div className="dt-between">
        <h2 className="dt-heading">{plan ? importedObject(objects, plan.object) : 'Import'}: {view.fileName} <Badge tone={words.tone}>{words.label}</Badge></h2>
        <div className="dt-buttons">
          {working ? <Button disabled={busy} onClick={() => act(() => api.cancel(id))}>Stop Import</Button> : null}
          {status === 'failed' ? <Button variant="brand" disabled={busy} onClick={() => act(() => api.run(id, (view.needsConfirmation ?? []).map((f) => f.name)))}>Start Again</Button> : null}
          {status === 'failed' && !counts && onOpen ? <Button disabled={busy} onClick={() => act(() => api.preview(id))}>Preview Again</Button> : null}
          {status === 'previewed' && onOpen ? <Button variant="brand" onClick={() => onOpen(view)}>Review Again</Button> : null}
          {view.canUndo ? <Button disabled={busy} onClick={() => setAsked(true)}>Undo Import</Button> : null}
          {actions}
        </div>
      </div>
      {error && !asked ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      {loaded.error ? <InlineAlert variant="warning">{loaded.error} The import goes on without this page.</InlineAlert> : null}
      {view.message ? <InlineAlert variant="error">{view.message}</InlineAlert> : null}
      {view.cancelled ? <InlineAlert variant="warning">This import was stopped. The rows before that stay as they were imported{counts?.skipped ? `; ${many(counts.skipped, 'row')} ${counts.skipped === 1 ? 'was' : 'were'} left out` : ''}.</InlineAlert> : null}
      {status === 'previewed' && view.startedAt ? <InlineAlert variant="info">The import was stopped before it changed anything.</InlineAlert> : null}

      {working ? (
        <div className="dt-progress">
          <ProgressIndicator steps={STAGES} current={status} showLabels />
          <p role="status">{status === 'backing-up' ? (plan?.mode === 'insert' ? 'Getting ready. New records need no backup copy.' : 'Making a backup copy of every record the file matches, and reading it back. Nothing is changed before that is done.') : 'Your import has started. You can leave this page; the import goes on.'}</p>
          <ProgressBar value={view.progress} label={words.label} />
        </div>
      ) : status === 'undoing' ? (
        <div className="dt-progress"><p role="status">Putting the records back as they were.</p><ProgressBar value={view.progress} label={words.label} /></div>
      ) : null}

      {counts && hasResults(view) ? (
        <>
        <Counts items={[{ label: 'created', n: counts.create }, { label: 'updated', n: counts.update }, { label: 'unchanged', n: counts.unchanged }, ...(counts.skipped ? [{ label: 'skipped', n: counts.skipped }] : []), { label: 'failed', n: counts.failed, bad: true }]} />
        {counts.kept ? <p>{many(counts.kept, 'value')} in the file {counts.kept === 1 ? 'differs' : 'differ'} from what the record says. The record keeps its own.</p> : null}
        </>
      ) : null}
      {view.undo ? (
        <>
          <h3 className="dt-title">Undo</h3>
          <Counts items={[{ label: 'put back', n: view.undo.restored }, { label: 'taken out again', n: view.undo.removed }, { label: 'left alone', n: view.undo.leftAlone, bad: true }]} />
        </>
      ) : null}
      {counts && !isBusy(view) && hasResults(view) ? (
        <div className="dt-buttons dt-buttons_start">
          <ResultsButton view={view} which="all">Download Results</ResultsButton>
          {counts.failed ? <ResultsButton view={view} which="failed">Download Failed Rows</ResultsButton> : null}
        </div>
      ) : null}
      {view.undo ? <Problems title="Records the undo left alone" problems={view.problems} total={view.undo.leftAlone} /> : counts && hasResults(view) ? <Problems title="Rows that failed" problems={view.problems} total={counts.failed} /> : null}

      <h3 className="dt-title">Details</h3>
      <Facts rows={[
        plan ? ['Action', modeWords(plan.mode)] : null, ['Rows in the file', count(view.rowCount)], runner ? ['Started by', name(runner)] : null, runner && view.createdBy && runner !== view.createdBy ? ['Uploaded by', name(view.createdBy)] : null, view.startedAt ? ['Started', moment(view.startedAt)] : null,
        view.finishedAt ? ['Finished', moment(view.finishedAt)] : null, view.finishedAt && view.startedAt ? ['Took', lasted(view.startedAt, view.finishedAt)] : null,
      ]} />
      {counts && hasResults(view) ? <p className="dt-weak">The results file is kept for 30 days. {plan?.mode !== 'insert' ? 'The backup copy is kept for good. ' : ''}Only the newest import of {object ? inSentence(object.labelPlural) : 'an object'} can be undone.</p> : null}
      {asked ? (
        <ConfirmModal title="Undo Import" confirmLabel="Undo Import" busy={busy} onCancel={() => setAsked(false)} onConfirm={() => act(() => api.undo(id))}>
          {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
          <p>Records that were updated get the values back that they had before. Records that were created are taken out again.</p>
          <p>A record that was changed after the import is left alone, and you see a list of those.</p>
        </ConfirmModal>
      ) : null}
    </div>
  );
}
