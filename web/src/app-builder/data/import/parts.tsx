import { useState, type ReactNode } from 'react';
import { Button, useArea, useToast } from '../../../ui';
import { messageOf } from '../../../sales/api/client';
import { saveFile, useDataApi, type ImportFieldsView, type ImportPreviewRow, type ImportView, type WhichRows } from '../api';
import { count, ROW_ACTIONS, valueWords } from '../words';

export function Facts({ rows }: { readonly rows: readonly (readonly [label: string, value: ReactNode] | null)[] }) {
  return <dl className="dt-facts">{rows.filter((r) => r !== null).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export function Counts({ items }: { readonly items: readonly { readonly label: string; readonly n: number; readonly bad?: boolean }[] }) {
  return <ul className="dt-counts">{items.map(({ label, n, bad }) => <li key={label} className={bad && n > 0 ? 'dt-bad' : undefined}><strong>{count(n)}</strong> {label}</li>)}</ul>;
}

/** The rows that failed, with the reason and the row's number in the file. */
export function Problems({ title, problems, total, children }: { readonly title: string; readonly problems: ImportView['problems']; readonly total: number; readonly children?: ReactNode }) {
  if (problems.length === 0) return null;
  return (
    <section aria-label={title}>
      <h4 className="dt-title">{title}</h4>
      <table className="dt-table">
        <thead><tr><th scope="col" className="dt-narrow">Row</th><th scope="col">Reason</th></tr></thead>
        <tbody>{problems.map((p) => <tr key={p.row}><th scope="row">{count(p.row)}</th><td>{p.message}</td></tr>)}</tbody>
      </table>
      {total > problems.length ? <p className="dt-weak">These are the first {count(problems.length)} of {count(total)}. The file has them all.</p> : null}
      {children}
    </section>
  );
}

/** The first rows as they will be saved: each field with what it holds now and what it will hold. */
export function PreviewRows({ rows, fields, problems }: { readonly rows: readonly ImportPreviewRow[]; readonly fields: ImportFieldsView['fields']; readonly problems: ImportView['problems'] }) {
  const { timeZone } = useArea();
  const typeOf = new Map(fields.map((f) => [f.name, f.type]));
  return (
    <table className="dt-table dt-table_groups">
      <thead><tr><th scope="col" className="dt-narrow">Row</th><th scope="col" className="dt-action">Action</th><th scope="col">Field</th><th scope="col">Old Value</th><th scope="col">New Value</th></tr></thead>
      {rows.map((r) => {
        const head = <><th scope="row" rowSpan={Math.max(r.fields.length, 1)}>{count(r.row)}</th><td rowSpan={Math.max(r.fields.length, 1)} className={r.action === 'failed' ? 'dt-bad' : undefined}>{ROW_ACTIONS[r.action]}</td></>;
        const words = r.action === 'failed' ? problems.find((p) => p.row === r.row)?.message ?? 'This row fails.' : 'Nothing changes: the record already holds these values.';
        return (
          <tbody key={r.row}>
            {r.fields.length === 0 ? <tr>{head}<td colSpan={3}>{words}</td></tr> : r.fields.map((f, i) => {
              const shown = (v: typeof f.from): string => valueWords(v, typeOf.get(f.name) ?? 'string', timeZone);
              return <tr key={f.name}>{i === 0 ? head : null}<td>{f.label}</td><td className="dt-weak">{f.fromName ?? shown(f.from)}</td><td>{f.toName ?? shown(f.to)}</td></tr>;
            })}
          </tbody>
        );
      })}
    </table>
  );
}

/** A results file: every row of the import with what became of it, or only some of them. */
export function ResultsButton({ view, which, children }: { readonly view: Pick<ImportView, 'id' | 'fileName'>; readonly which: WhichRows; readonly children: ReactNode }) {
  const api = useDataApi();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const get = async (): Promise<void> => {
    setBusy(true);
    try {
      saveFile(await api.results(view.id, which), `${view.fileName.replace(/\.[^.]*$/, '')} - ${which === 'all' ? 'results' : which}.csv`);
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    } finally {
      setBusy(false);
    }
  };
  return <Button icon="utility:download" disabled={busy} onClick={() => void get()}>{children}</Button>;
}
