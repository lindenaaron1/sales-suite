import { useState } from 'react';
import { useAllowed, useDescribe, useLoad, useSession } from '../../../sales/api/context';
import { Badge, Button, Card, Combobox, ConfirmModal, DataTable, DualListbox, Illustration, InlineAlert, RadioGroup, Spinner, fileSize, useToast, type Column } from '../../../ui';
import { useRequest } from '../../designs/windows';
import { useMoment, usePersonName } from '../../frame/context';
import { FilterList } from '../../objects/filters/FilterInputs';
import type { FilterRow } from '../../objects/filters/rows';
import { saveFile, useDataApi,type ExportRequest, type ExportView } from '../api';
import { DataFrame } from '../DataFrame';
import { usePolled } from '../poll';
import { count, EXPORT_STATUS, lasted, many } from '../words';
import { exportable, FORMATS } from './ExportWindow';
import { ScheduleWindow, scheduleWords } from './Schedule';

/** The request for some or all fields of an object, with the filters that have a field. */
export function objectExport(object: string, columns: 'all' | readonly string[], filters: readonly FilterRow[], format: ExportRequest['format']): ExportRequest {
  const used = filters.filter((f) => f.field).map((f) => ({ field: f.field, operator: f.operation, value: f.value }));
  return { source: { object, spec: { object, fields: columns === 'all' ? [] : columns, filters: used, logic: null, sort: [] } }, columns, format };
}

/** Exports any object, or everything at once, and lists the files that are there. */
export function ExportPage() {
  const api = useDataApi();
  const exports = usePolled('exports', () => api.exports(), (list) => list.some((e) => e.status === 'running'), 2000);
  return (
    <DataFrame tab="export">
      <ObjectExport onStarted={exports.reload} />
      <FullExport running={exports.data?.some((e) => e.kind === 'full' && e.status === 'running') ?? false} onStarted={exports.reload} />
      <Card title="Exports" flush>
        {exports.error ? <div className="dt-pad"><InlineAlert variant="error">{exports.error} <Button variant="base" onClick={exports.reload}>Try again</Button></InlineAlert></div> : null}
        {exports.data ? <ExportTable rows={exports.data} /> : exports.loading ? <div className="dt-wait"><Spinner /></div> : null}
      </Card>
    </DataFrame>
  );
}

function ObjectExport({ onStarted }: { readonly onStarted: () => void }) {
  const api = useDataApi();
  const toast = useToast();
  const { objects: all } = useSession();
  const { may } = useAllowed();
  const objects = all.filter((o) => may(o.name, 'export'));
  const [object, setObject] = useState<string | null>(null);
  const [columns, setColumns] = useState<'all' | 'choose'>('all');
  const [fields, setFields] = useState<readonly string[]>([]);
  const [filters, setFilters] = useState<readonly FilterRow[]>([]);
  const [format, setFormat] = useState<ExportRequest['format']>('csv');
  const [tried, setTried] = useState(false);
  const describe = useDescribe(object);
  const { busy, error, clear, run } = useRequest();
  const noFields = columns === 'choose' && fields.length === 0;
  const noField = filters.some((f) => !f.field);
  const start = (): void => {
    setTried(true);
    if (!object || noFields || noField) return;
    void run(async () => {
      const { name } = await api.startExport(objectExport(object, columns === 'all' ? 'all' : fields, filters, format));
      toast({ variant: 'success', title: `The export of ${name} has started.`, message: 'Its file appears in the list below.' });
      setTried(false);
      onStarted();
    });
  };
  return (
    <Card title="Export an object">
      <div className="dt-form dt-limited">
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        <Combobox label="Object" required searchable className="dt-short" options={objects.sort((a, b) => a.labelPlural.localeCompare(b.labelPlural)).map((o) => ({ value: o.name, label: o.labelPlural }))} value={object}
          error={tried && !object ? 'Complete this field.' : null} onChange={(o) => { setObject(o); setFields([]); setFilters([]); clear(); }} />
        {object ? (describe ? (
          <>
            <RadioGroup label="Fields" value={columns} onChange={setColumns} options={[{ value: 'all', label: 'All fields' }, { value: 'choose', label: 'Choose fields' }]} />
            {columns === 'choose' ? <DualListbox label="Fields to export" required availableLabel="Available Fields" selectedLabel="Fields in the File" options={exportable(describe.fields)} value={fields} onChange={setFields} error={tried && noFields ? 'Choose at least one field.' : null} /> : null}
            <div><h4 className="dt-title">Filters</h4><p className="dt-weak">Without a filter every record is exported.</p></div>
            <FilterList label="Filters" rows={filters} fields={describe.fields} onChange={setFilters} error={tried && noField ? 'Choose a field for each filter, or delete the filter.' : null} />
            <RadioGroup label="Format" options={FORMATS} value={format} onChange={setFormat} />
          </>
        ) : <Spinner size="small" />) : null}
        <div><Button variant="brand" disabled={busy} onClick={start}>Export</Button></div>
      </div>
    </Card>
  );
}

const NO_JOB = 'Not known at the moment';

/** Every object as a CSV file in one zip, now or by the weekly schedule. */
function FullExport({ running, onStarted }: { readonly running: boolean; readonly onStarted: () => void }) {
  const api = useDataApi();
  const toast = useToast();
  const moment = useMoment();
  const job = useLoad('weekly export', () => api.job('weekly-export'));
  const schedule = useLoad('export schedule', () => api.exportSchedule());
  const [asked, setAsked] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const { busy, error, run } = useRequest();
  const last = job.data?.runs[0];
  const start = (): void => void run(async () => {
    await api.startFullExport();
    toast({ variant: 'success', title: 'The export of all data has started.', message: 'Its file appears in the list below.' });
    setAsked(false);
    onStarted();
  });
  return (
    <Card title="Export all data" actions={<><Button disabled={running} onClick={() => setAsked(true)}>Export Now</Button><Button disabled={!schedule.data} onClick={() => setScheduling(true)}>Schedule Export</Button></>}>
      <div className="dt-limited">
        <p>Writes all your records as CSV files, one for each object, in one zip file with the record ids. The file is on this page for 48 hours and is then deleted.</p>
        <p>Not in it: attached files, pictures in notes, calculated fields, the Recycle Bin, and what you built in the App Builder. For a copy of everything, choose File, Back up… in the menu of the window program.</p>
        <dl className="dt-facts">
          <div><dt>Scheduled export</dt><dd>{schedule.data ? scheduleWords(schedule.data) : schedule.error ? <span className="dt-bad">{schedule.error}</span> : ''}</dd></div>
          <div><dt>Last scheduled export</dt><dd>{!job.data ? (job.loading ? '' : NO_JOB) : !last ? 'None yet' : <>{moment(last.startedAt)}: {last.ok === null ? 'in progress' : last.ok ? `${many(last.counts['records'] ?? 0, 'record')}, took ${lasted(last.startedAt, last.finishedAt)}` : <span className="dt-bad">{last.error ?? 'failed'}</span>}</>}</dd></div>
        </dl>
      </div>
      {asked ? (
        <ConfirmModal title="Export All Data" confirmLabel="Start Export" busy={busy} onCancel={() => setAsked(false)} onConfirm={start}>
          {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
          <p>The file holds your customers' data, but no attached files and pictures. Keep it in a safe place after you download it.</p>
        </ConfirmModal>
      ) : null}
      {scheduling && schedule.data ? <ScheduleWindow saved={schedule.data} onSaved={schedule.set} onClose={() => setScheduling(false)} /> : null}
    </Card>
  );
}

function ExportTable({ rows }: { readonly rows: readonly ExportView[] }) {
  const api = useDataApi();
  const person = usePersonName();
  const moment = useMoment();
  const { busy, error, run } = useRequest();
  const get = (e: ExportView): void => void run(async () => { saveFile(await api.exportFile(e.id), e.fileName); });
  const status = (e: ExportView): string => (e.status === 'failed' && e.message ? `Failed: ${e.message}` : EXPORT_STATUS[e.status]);
  const columns: Column<ExportView>[] = [
    { id: 'name', label: 'File', noMenu: true, minWidth: 160, text: (e) => e.fileName, render: (e) => e.fileName },
    { id: 'status', label: 'Status', noMenu: true, width: 150, text: status, render: (e) => <Badge tone={e.status === 'done' ? 'success' : e.status === 'failed' ? 'error' : 'default'}>{status(e)}</Badge> },
    { id: 'rows', label: 'Rows', noMenu: true, width: 80, align: 'right', render: (e) => (e.rowCount === null ? '' : count(e.rowCount)) },
    { id: 'size', label: 'Size', noMenu: true, width: 80, align: 'right', render: (e) => (e.bytes === null ? '' : fileSize(e.bytes)) },
    { id: 'by', label: 'Exported By', noMenu: true, width: 130, text: (e) => person(e.createdBy), render: (e) => person(e.createdBy) },
    { id: 'at', label: 'Date', noMenu: true, width: 155, text: (e) => moment(e.createdAt), render: (e) => moment(e.createdAt) },
    { id: 'until', label: 'Kept Until', noMenu: true, width: 155, render: (e) => (e.status === 'done' && e.expiresAt ? moment(e.expiresAt) : '') },
    { id: 'get', label: 'Download', noMenu: true, width: 110, render: (e) => (e.status === 'done' ? <Button variant="base" disabled={busy} aria-label={`Download ${e.fileName}`} onClick={() => get(e)}>Download</Button> : '') },
  ];
  return (
    <>
      {error ? <div className="dt-pad"><InlineAlert variant="error">{error}</InlineAlert></div> : null}
      <DataTable label="Exports" columns={columns} rows={rows} rowId={(e) => e.id} empty={<Illustration picture="none" title="No exports yet.">Files you export are listed here for 48 hours; who exported what stays in the list.</Illustration>} />
    </>
  );
}
