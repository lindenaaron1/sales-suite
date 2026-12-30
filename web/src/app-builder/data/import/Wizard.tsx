import { useEffect, useRef, useState } from 'react';
import { useLoad, useSession } from '../../../sales/api/context';
import { Button, InlineAlert, ProgressIndicator, Spinner } from '../../../ui';
import { useRequest } from '../../designs/windows';
import { useDataApi, type ImportView } from '../api';
import { usePolled } from '../poll';
import { isBusy } from '../words';
import { ChooseStep, type FileChoice } from './ChooseStep';
import { chooseProblems, draftOf, keepMapping, mapProblems, planOf, startDraft, withObject, type ImportDraft } from './draft';
import { MapStep } from './MapStep';
import { mayStart, PreviewStep } from './PreviewStep';
import '../data.css';

const STEPS = [{ id: 'choose', label: 'Choose data' }, { id: 'map', label: 'Edit mapping' }, { id: 'review', label: 'Review & Start Import' }] as const;
type Step = (typeof STEPS)[number]['id'];

/** How long to wait for a preview that was left to end. */
const STOPPING_MS = 60_000;

export interface ImportWizardProps {
  /** An import that was left before its start; without it a new one begins. */
  readonly from?: ImportView | null;
  /** The object of the list it was opened from. */
  readonly object?: string | null;
  /** The import has begun: show its page. */
  readonly onStarted: (view: ImportView) => void;
  readonly onCancel: () => void;
  /** Whether leaving now loses choices. */
  readonly onDirty?: (dirty: boolean) => void;
}

/** The import, step by step: what and where, which column goes where, and a trial before the start. */
export function ImportWizard({ from = null, object = null, onStarted, onCancel, onDirty }: ImportWizardProps) {
  const api = useDataApi();
  const { objects, generation } = useSession();
  const [draft, setDraft] = useState<ImportDraft>(() => (from ? draftOf(from) : startDraft(object)));
  const [file, setFile] = useState<FileChoice | null>(() => from && { name: from.fileName, encoding: null, separator: null });
  /** The file as the server read it, with the choice it was read with. */
  const [read, setRead] = useState<{ readonly view: ImportView; readonly file: FileChoice | null; readonly object: string | null } | null>(() => from && { view: from, file: null, object: from.plan?.object ?? null });
  const [step, setStep] = useState<Step>(from?.plan ? (from.status === 'planned' ? 'map' : 'review') : 'choose');
  const [tried, setTried] = useState(false);
  const [confirmed, setConfirmed] = useState<readonly string[]>([]);
  const { busy, error, clear, run } = useRequest();
  const fields = useLoad(draft.object && `import fields ${draft.object}@${generation}`, () => api.importFields(draft.object!));
  const trial = usePolled(step === 'review' && read ? `import ${read.view.id}` : null, () => api.import(read!.view.id), isBusy);
  const view = trial.data ?? read?.view ?? null;
  const label = objects.find((o) => o.name === draft.object)?.label ?? '';
  const heading = useRef<HTMLHeadingElement | null>(null);
  const stopping = useRef(false);

  const isDirty = file !== null || draft.mode !== null;
  useEffect(() => { onDirty?.(isDirty); }, [isDirty, onDirty]);
  useEffect(() => { heading.current?.focus(); }, [step]);

  const change = (more: Partial<ImportDraft>): void => setDraft((d) => ({ ...d, ...more }));
  const go = (to: Step): void => { setStep(to); setTried(false); setConfirmed([]); clear(); };
  const failed = chooseProblems(draft, file !== null);

  const toMapping = (): void => {
    setTried(true);
    if (Object.keys(failed).length || !file) return;
    void run(async () => {
      const unread = !read || (file.file !== undefined && read.file !== file);
      const next = unread ? await api.upload(file.file!, draft.object!, file) : read.object === draft.object ? read.view : await api.import(read.view.id, draft.object);
      const fresh = next !== read?.view;
      setRead({ view: next, file, object: draft.object });
      if (fresh || draft.mapping.length === 0) change({ mapping: keepMapping(draft.mapping, next.columns) });
      go('map');
    });
  };
  const toReview = (): void => {
    setTried(true);
    const plan = planOf(draft);
    if (!plan || !read || !fields.data || mapProblems(draft, fields.data).stop.length) return;
    void run(async () => {
      // A stopped trial ends after the rows it is at; until then the server takes no new choices.
      const latest = Date.now() + STOPPING_MS;
      while (stopping.current && isBusy(await api.import(read.view.id))) {
        if (Date.now() > latest) throw new Error('The preview you left is still being stopped. Try again in a minute.');
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      stopping.current = false;
      await api.plan(read.view.id, plan);
      const trying = await api.preview(read.view.id);
      setRead({ ...read, view: { ...trying, columns: read.view.columns } });
      trial.set(trying);
      go('review');
    });
  };
  const again = (): void => void run(async () => { trial.set(await api.preview(read!.view.id)); });
  const start = (): void => void run(async () => { onStarted(await api.run(read!.view.id, confirmed)); });
  const back = (): void => {
    // A trial of choices that are about to change is of no use.
    if (step === 'review' && view?.status === 'previewing') {
      stopping.current = true;
      void api.cancel(view.id).catch(() => undefined);
    }
    go(step === 'review' ? 'map' : 'choose');
  };

  return (
    <div className="dt-wizard">
      <div className="dt-steps"><ProgressIndicator steps={STEPS} current={step} showLabels /></div>
      <div className="dt-body">
        <h2 ref={heading} tabIndex={-1} className="dt-heading">{step === 'choose' ? 'Choose your data' : step === 'map' ? `Edit Field Mapping: ${objects.find((o) => o.name === draft.object)?.labelPlural ?? ''}` : 'Review & Start Import'}</h2>
        {error ? <InlineAlert variant="error">{error}{step === 'review' && view?.status === 'previewed' ? <> <Button variant="base" onClick={again}>Run the preview again</Button></> : null}</InlineAlert> : null}
        {fields.error ? <InlineAlert variant="error">{fields.error} <Button variant="base" onClick={fields.reload}>Try again</Button></InlineAlert> : null}
        {trial.error && step === 'review' ? <InlineAlert variant="warning">{trial.error}</InlineAlert> : null}
        {step === 'choose' ? (
          <ChooseStep draft={draft} file={file} fields={fields.data} problems={tried ? failed : {}} onChange={change} onFile={setFile} onObject={(to) => setDraft((d) => withObject(d, to))} />
        ) : !view || !fields.data ? <div className="dt-wait"><Spinner /></div>
          : step === 'map' ? <MapStep draft={draft} view={read!.view} fields={fields.data} objectLabel={label} tried={tried} onReloadFields={fields.reload} onChange={change} />
            : <PreviewStep draft={draft} view={view} fields={fields.data} objectLabel={objects.find((o) => o.name === draft.object)?.labelPlural ?? ''} confirmed={confirmed} onConfirmed={setConfirmed} onStop={() => void run(async () => { trial.set(await api.cancel(view.id)); })} onAgain={again} />}
      </div>
      <footer className="dt-footer">
        <Button onClick={onCancel}>Cancel</Button>
        <span className="dt-footer-end">
          {busy ? <Spinner size="x-small" label="Working" /> : null}
          {step !== 'choose' ? <Button disabled={busy} onClick={back}>Previous</Button> : null}
          {step === 'review' ? <Button variant="brand" disabled={busy || !view || !mayStart(view, confirmed)} onClick={start}>Start Import</Button>
            : <Button variant="brand" disabled={busy || (step === 'choose' && draft.object !== null && !fields.data)} onClick={step === 'choose' ? toMapping : toReview}>Next</Button>}
        </span>
      </footer>
    </div>
  );
}
