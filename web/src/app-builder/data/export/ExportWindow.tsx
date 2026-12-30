import { useEffect, useRef, useState } from 'react';
import { useDescribe } from '../../../sales/api/context';
import { Button, DualListbox, InlineAlert, Modal, RadioGroup, Spinner, fileSize } from '../../../ui';
import { useRequest } from '../../designs/windows';
import { fieldOptions } from '../../objects/shared';
import { saveFile, useDataApi, type ExportRequest } from '../api';
import { usePolled } from '../poll';
import { many } from '../words';
import '../data.css';

type Format = ExportRequest['format'];
export const FORMATS: readonly { readonly value: Format; readonly label: string }[] = [{ value: 'csv', label: 'CSV (UTF-8)' }, { value: 'xlsx', label: 'Excel (.xlsx)' }];

export interface ExportWindowProps {
  readonly source: ExportRequest['source'];
  /** What is exported, such as the name of the list. */
  readonly title: string;
  /** Whose fields "Choose fields" offers; null for a report. */
  readonly object: string | null;
  /** How many records the list has, when that is known. */
  readonly total?: number | null;
  /** The ids of the rows that are ticked. */
  readonly selected?: readonly string[];
  readonly onClose: () => void;
}

/** Exports a list view or a report as it stands: its filters and sort, all of it or the ticked rows. */
export function ExportWindow({ source, title, object, total = null, selected = [], onClose }: ExportWindowProps) {
  const api = useDataApi();
  const describe = useDescribe(object);
  const isReport = 'report' in source;
  const [rows, setRows] = useState<'all' | 'selected'>(selected.length ? 'selected' : 'all');
  const [columns, setColumns] = useState<'visible' | 'all' | 'choose'>('visible');
  const [fields, setFields] = useState<readonly string[]>([]);
  const [layout, setLayout] = useState<'formatted' | 'details'>('formatted');
  const [format, setFormat] = useState<Format>('csv');
  const [id, setId] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const { busy, error, clear, run } = useRequest();
  const file = usePolled(id && `export ${id}`, () => api.export(id!), (e) => e.status === 'running');
  const made = file.data;

  const download = (): void => void run(async () => { saveFile(await api.exportFile(made!.id), made!.fileName); });
  const given = useRef<string | null>(null);
  const isReady = made?.status === 'done';
  useEffect(() => {
    if (!isReady || given.current === id) return;
    given.current = id;
    download();
    // Once for each export; the button gives the file again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady, id]);

  const missing = !isReport && columns === 'choose' && fields.length === 0;
  const start = (): void => {
    setTried(true);
    if (missing) return;
    const real: Format = isReport && layout === 'formatted' ? 'xlsx' : format;
    void run(async () => {
      const { id: started } = await api.startExport({
        source, format: real, columns: isReport ? 'visible' : columns === 'choose' ? fields : columns, ...(rows === 'selected' && { ids: selected }), ...(isReport && { reportLayout: layout }),
      });
      setId(started);
    });
  };
  const again = (): void => { setId(null); clear(); };

  if (id) {
    return (
      <Modal title={`Export ${title}`} onClose={onClose} footerStart={made && made.status !== 'running' ? <Button onClick={again}>Export Again</Button> : null}
        footer={<><Button variant={isReady ? 'neutral' : 'brand'} onClick={onClose}>Close</Button>{isReady ? <Button variant="brand" disabled={busy} onClick={download}>Download</Button> : null}</>}>
        {error ?? file.error ? <InlineAlert variant="error">{error ?? file.error}</InlineAlert> : null}
        {!made || made.status === 'running' ? <div className="dt-wait"><Spinner label="Making the file" /><p role="status">Making the file. This can take a minute for a long list.</p></div>
          : made.status === 'done' ? <p role="status"><strong>{made.fileName}</strong> is ready: {many(made.rowCount ?? 0, 'row')}{made.bytes !== null ? `, ${fileSize(made.bytes)}` : ''}. The download starts by itself. The file is kept for 48 hours.</p>
            : <InlineAlert variant="error">{made.message ?? 'The file could not be made. Try again.'}</InlineAlert>}
      </Modal>
    );
  }
  return (
    <Modal title={`Export ${title}`} size={columns === 'choose' ? 'medium' : 'small'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={busy} onClick={start}>Export</Button></>}>
      <div className="dt-form">
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        {isReport ? (
          <RadioGroup label="Export View" value={layout} onChange={setLayout} options={[
            { value: 'formatted', label: 'Formatted Report', description: 'Export the report with its groupings, subtotals and totals.' },
            { value: 'details', label: 'Details Only', description: 'Export only the detail rows.' }]} />
        ) : (
          <>
            <RadioGroup label="Records" value={rows} onChange={setRows} options={[
              { value: 'all', label: total === null ? 'Every record of this list' : `Every record of this list (${many(total, 'record')})`, description: 'With its filters and in its order.' },
              { value: 'selected', label: selected.length ? `Only the selected ${selected.length === 1 ? 'record' : `${selected.length} records`}` : 'Only the selected records', disabled: selected.length === 0 }]} />
            <RadioGroup label="Fields" value={columns} onChange={setColumns} options={[{ value: 'visible', label: 'Visible columns' }, { value: 'all', label: 'All fields' }, { value: 'choose', label: 'Choose fields' }]} />
            {columns === 'choose' ? (describe
              ? <DualListbox label="Fields to export" required availableLabel="Available Fields" selectedLabel="Fields in the File" options={exportable(describe.fields)} value={fields} onChange={setFields} error={tried && missing ? 'Choose at least one field.' : null} />
              : <Spinner size="small" />) : null}
          </>
        )}
        {isReport && layout === 'formatted' ? <p className="dt-weak">Format: Excel (.xlsx)</p> : <RadioGroup<Format> label="Format" options={FORMATS} value={format} onChange={setFormat} />}
      </div>
    </Modal>
  );
}

/** An address as a whole is not a column of a file: its parts are. */
export const exportable = (fields: Parameters<typeof fieldOptions>[0]): ReturnType<typeof fieldOptions> => fieldOptions(fields.filter((f) => f.type !== 'address' && f.type !== 'location'));
