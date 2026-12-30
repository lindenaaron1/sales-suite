import { useSession } from '../../../sales/api/context';
import { Badge, Button, Card, DataTable, Icon, Illustration, InlineAlert, Spinner, type Column } from '../../../ui';
import { useMoment, usePersonName } from '../../frame/context';
import { useGo } from '../../frame/leave';
import { pathTo } from '../../frame/routes';
import { Go } from '../../objects/shared';
import { useDataApi, type ImportView } from '../api';
import { DataFrame } from '../DataFrame';
import { usePolled } from '../poll';
import { count, hasResults, importedObject, importStatus, isBusy, modeWords } from '../words';

export interface ImportsTableProps {
  /** Opens an import in place. Without it each one is a link to its own page. */
  readonly onOpen?: (id: string) => void;
  /** Without it only the signed-in person is named. */
  readonly personName?: (id: string) => string;
}

/** Every import that was made, with its results. */
export function ImportsTable({ onOpen, personName }: ImportsTableProps) {
  const api = useDataApi();
  const moment = useMoment();
  const { objects, user } = useSession();
  const person = (i: ImportView): string => { const id = i.runBy ?? i.createdBy ?? ''; return personName?.(id) ?? (id === user.id ? user.name : ''); };
  const imports = usePolled('imports', () => api.imports(), (list) => list.some(isBusy), 3000);
  // A file that was uploaded and then left says nothing: it holds no choices and is deleted after 30 days.
  const rows = (imports.data ?? []).filter((i) => i.status !== 'uploaded');
  const path = (i: ImportView): string => pathTo('data', 'import', i.id);
  const object = (i: ImportView): string => (i.plan ? importedObject(objects, i.plan.object) : '');
  const number = (id: string, label: string, of: (c: NonNullable<ImportView['counts']>) => number): Column<ImportView> => ({ id, label, noMenu: true, width: 72, align: 'right', render: (i) => (i.counts && hasResults(i) ? count(of(i.counts)) : '') });
  const columns: Column<ImportView>[] = [
    { id: 'file', label: 'File', noMenu: true, minWidth: 120, text: (i) => i.fileName, render: (i) => (onOpen ? <Button variant="base" onClick={() => onOpen(i.id)}>{i.fileName}</Button> : <Go to={path(i)}>{i.fileName}</Go>) },
    { id: 'object', label: 'Object', noMenu: true, width: 95, text: object, render: object },
    { id: 'action', label: 'Action', noMenu: true, width: 140, text: (i) => (i.plan ? modeWords(i.plan.mode) : ''), render: (i) => (i.plan ? modeWords(i.plan.mode) : '') },
    { id: 'status', label: 'Status', noMenu: true, width: 165, text: (i) => importStatus(i).label, render: (i) => { const s = importStatus(i); return <Badge tone={s.tone}>{s.label}</Badge>; } },
    number('created', 'Created', (c) => c.create), number('updated', 'Updated', (c) => c.update), number('failed', 'Failed', (c) => c.failed),
    { id: 'by', label: 'Started By', noMenu: true, width: 105, text: person, render: person },
    { id: 'at', label: 'Date', noMenu: true, width: 145, text: (i) => moment(i.startedAt ?? i.createdAt ?? ''), render: (i) => moment(i.startedAt ?? i.createdAt ?? '') },
  ];
  return (
    <>
      {imports.error ? <div className="dt-pad"><InlineAlert variant="error">{imports.error} <Button variant="base" onClick={imports.reload}>Try again</Button></InlineAlert></div> : null}
      {imports.data ? (
        <DataTable label="Imports" columns={columns} rows={rows} rowId={(i) => i.id} empty={<Illustration picture="none" title="No imports yet.">Every import is listed here with its results.</Illustration>} />
      ) : imports.loading ? <div className="dt-wait"><Spinner /></div> : null}
    </>
  );
}

/** The start of Import, and every import that was made. */
export function ImportListPage() {
  const go = useGo();
  const person = usePersonName();
  return (
    <DataFrame tab="import">
      <Card>
        <div className="dt-launch">
          <Icon name="standard:file" size="large" />
          <div>
            <h2 className="dt-heading">Import your data</h2>
            <p>Add or update many records at once from a CSV or Excel file. You see what every row will do before anything changes, a backup copy is made first, and the newest import can be undone.</p>
          </div>
          <Button variant="brand" onClick={() => go(pathTo('data', 'import'))}>Launch Wizard</Button>
        </div>
      </Card>
      <Card title="Imports" flush><ImportsTable personName={person} /></Card>
    </DataFrame>
  );
}
