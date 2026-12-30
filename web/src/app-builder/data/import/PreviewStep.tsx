import { Button, Checkbox, InlineAlert, ProgressBar } from '../../../ui';
import { useLoad } from '../../../sales/api/context';
import { useMoment } from '../../frame/context';
import { useDataApi, type ImportFieldsView, type ImportView } from '../api';
import { count, many, modeWords } from '../words';
import { importedBefore, type ImportDraft } from './draft';
import { Counts, Facts, PreviewRows, Problems, ResultsButton } from './parts';

const RULES = { replace: 'Replace what is there; a blank cell changes nothing', fillOnly: 'Fill only empty fields', blankClears: 'Blank cells clear the field' } as const;

/** Whether the import may start: something would be imported, and the person agreed to every field that asks for it. */
export function mayStart({ status, counts, plan, needsConfirmation = [] }: ImportView, confirmed: readonly string[]): boolean {
  const some = counts !== null && (counts.create + counts.update > 0 || (Boolean(plan?.campaignId) && counts.unchanged > 0));
  return status === 'previewed' && some && needsConfirmation.every((f) => confirmed.includes(f.name));
}

export interface PreviewStepProps {
  readonly draft: ImportDraft;
  readonly view: ImportView;
  readonly fields: ImportFieldsView;
  readonly objectLabel: string;
  readonly confirmed: readonly string[];
  readonly onConfirmed: (names: readonly string[]) => void;
  readonly onStop: () => void;
  readonly onAgain: () => void;
}

/** "Review & Start Import", with a trial of the whole file before anything changes. */
export function PreviewStep({ draft, view, fields, objectLabel, confirmed, onConfirmed, onStop, onAgain }: PreviewStepProps) {
  const label = (name: string | null): string => fields.matchFields.find((f) => f.name === name)?.label ?? fields.fields.find((f) => f.name === name)?.label ?? name ?? '';
  const mapped = draft.mapping.filter((m) => m.field).length;
  const { counts, preview = [], warnings = [], needsConfirmation = [] } = view;
  const changes = draft.mode !== 'insert';
  const api = useDataApi();
  const moment = useMoment();
  const others = useLoad(changes ? null : `imports before ${view.id}`, () => api.imports());
  const before = importedBefore(view, draft, others.data ?? []);
  return (
    <>
      <Facts rows={[
        ['Your import will include', `${objectLabel}, ${many(view.rowCount, 'row')} from ${view.fileName}`], ['Action', draft.mode && modeWords(draft.mode)],
        changes ? ['Matched by', [draft.matchField, draft.alsoMatch].filter(Boolean).map((f) => label(f)).join(' and ')] : null, changes ? ['Values', RULES[draft.values]] : null,
        ['Mapped fields', count(mapped)], ['Unmapped fields', count(draft.mapping.length - mapped)], draft.savedMap ? ['Saved mapping', draft.savedMap] : null,
        draft.leadSource && draft.mode !== 'update' ? ['Lead Source', draft.leadSource] : null, draft.campaign ? ['Campaign', draft.campaign.name] : null,
        ['Automations', draft.runAutomations ? 'Run for new and updated records' : 'Don\'t run'],
      ]} />
      {view.status === 'previewing' ? (
        <div className="dt-progress">
          <p role="status">Trying out every row. Nothing is changed.</p>
          <ProgressBar value={view.progress} label="Preview" />
          <Button onClick={onStop}>Stop</Button>
        </div>
      ) : view.status === 'planned' ? (
        <InlineAlert variant={view.message ? 'error' : 'info'}>{view.message ?? 'The preview was stopped. Nothing was changed.'} <Button variant="base" onClick={onAgain}>Run the preview again</Button></InlineAlert>
      ) : null}
      {before ? <InlineAlert variant="warning">You imported a file with this name and {many(view.rowCount, 'row')} on {moment(before.finishedAt ?? before.createdAt ?? '')}. Adding it again makes those records a second time.</InlineAlert> : null}
      {warnings.map((w) => <InlineAlert key={w} variant="warning">{w}</InlineAlert>)}
      {counts && view.status === 'previewed' ? (
        <>
          <h3 className="dt-title">What the import will do</h3>
          <Counts items={[{ label: 'to create', n: counts.create }, { label: 'to update', n: counts.update }, { label: 'without a change', n: counts.unchanged }, ...(counts.skipped ? [{ label: 'skipped', n: counts.skipped }] : []), { label: 'will fail', n: counts.failed, bad: true }]} />
          {counts.kept ? <p>{many(counts.kept, 'value')} in the file {counts.kept === 1 ? 'differs' : 'differ'} from what the record says. The record keeps its own.</p> : null}
          <InlineAlert variant="info">
            Nothing has been changed yet.{changes ? ' When you click Start Import, a backup copy of every record the file matches is made and read back first. Only then does the import begin.' : ' New records can be taken out again with Undo Import.'}
          </InlineAlert>
          {counts.create + counts.update + counts.unchanged === 0 ? <InlineAlert variant="error">Every row would fail, so there is nothing to import. Go back and check the mapping.</InlineAlert> : counts.create + counts.update === 0 && !draft.campaign ? <InlineAlert variant="info">No row would change anything, so there is nothing to import.</InlineAlert> : null}
          {needsConfirmation.length ? (
            <fieldset className="dt-confirm">
              <legend>This file changes statuses, stages or notes. Tick each one that is meant to change.</legend>
              {needsConfirmation.map((f) => <Checkbox key={f.name} label={`Change ${f.label}`} checked={confirmed.includes(f.name)} onChange={(on) => onConfirmed(on ? [...confirmed, f.name] : confirmed.filter((n) => n !== f.name))} />)}
            </fieldset>
          ) : null}
          <Problems title="Rows that will fail" problems={view.problems} total={counts.failed}><ResultsButton view={view} which="failed">Download Every Row That Will Fail</ResultsButton></Problems>
          {preview.length ? <><h4 className="dt-title">{preview.length === 1 ? 'The first row as it will be saved' : `The first ${count(preview.length)} rows as they will be saved`}</h4><PreviewRows rows={preview} fields={fields.fields} problems={view.problems} /></> : null}
        </>
      ) : null}
    </>
  );
}
