import { useState } from 'react';
import { useLoad } from '../../../sales/api/context';
import { Button, Checkbox, Combobox, ConfirmModal, InlineAlert, Input, Modal, useToast } from '../../../ui';
import { useRequest } from '../../designs/windows';
import { useDataApi, type ImportFieldsView, type ImportMap, type ImportView } from '../api';
import { count, many } from '../words';
import { applySaved, leftToPerson, mapProblems, unmatchedWords, withField, type ImportDraft } from './draft';
import { FieldPicker } from './FieldPicker';

export interface MapStepProps {
  readonly draft: ImportDraft;
  readonly view: ImportView;
  readonly fields: ImportFieldsView;
  readonly objectLabel: string;
  /** The person pressed Next with something missing. */
  readonly tried: boolean;
  readonly onReloadFields: () => void;
  readonly onChange: (change: Partial<ImportDraft>) => void;
}

/** "Edit Field Mapping": each column of the file, the field it goes to and an example. */
export function MapStep({ draft, view, fields, objectLabel, tried, onReloadFields, onChange }: MapStepProps) {
  const [open, setOpen] = useState<string | null>(null);
  const [onlyUnmapped, setOnlyUnmapped] = useState(false);
  const byName = new Map(fields.fields.map((f) => [f.name, f]));
  const problems = mapProblems(draft, fields);
  const mapped = draft.mapping.filter((m) => m.field).length;
  const unmapped = draft.mapping.length - mapped;
  const rows = onlyUnmapped && unmapped > 0 ? draft.mapping.filter((m) => !m.field) : draft.mapping;
  const samplesOf = (column: string): readonly string[] => view.columns.find((c) => c.name === column)?.samples.filter(Boolean) ?? [];
  const map = (column: string, field: string | null): void => { onChange({ mapping: withField(draft.mapping, column, field), savedMap: null }); setOpen(null); };
  const picked = open === null ? null : draft.mapping.find((m) => m.column === open);
  return (
    <>
      <p className="dt-lead">Your file has been auto-mapped to existing fields. Check each column, and change or map the ones that are not right. Unmapped columns are not imported.</p>
      <SavedMaps draft={draft} view={view} fields={fields} onChange={onChange} />
      {tried && problems.stop.length ? <InlineAlert variant="error">{problems.stop.join(' ')}</InlineAlert> : null}
      {problems.know.map((p) => <InlineAlert key={p} variant="warning">{p}</InlineAlert>)}
      <div className="dt-between">
        <p role="status"><strong>{many(mapped, 'column')} mapped</strong>, <span className={unmapped ? 'dt-bad' : undefined}>{count(unmapped)} unmapped</span>. {many(view.rowCount, 'row')} in {view.fileName}.</p>
        {unmapped > 0 ? <Checkbox label="Show only unmapped columns" checked={onlyUnmapped} onChange={setOnlyUnmapped} /> : null}
      </div>
      <table className="dt-table">
        <thead><tr><th scope="col" className="dt-narrow">Edit</th><th scope="col">Mapped {objectLabel} Field</th><th scope="col">CSV Header</th><th scope="col">Example</th><th scope="col">Example</th><th scope="col">Example</th></tr></thead>
        <tbody>
          {rows.map(({ column, field }) => {
            const samples = samplesOf(column);
            const guarded = field !== null && byName.get(field)?.guarded;
            const asks = field === null ? leftToPerson(column, fields.fields) : null;
            return (
              <tr key={column}>
                <td><Button variant="base" aria-label={`${field ? 'Change' : 'Map'} ${column}`} onClick={() => setOpen(column)}>{field ? 'Change' : 'Map'}</Button></td>
                <td>{field ? <>{byName.get(field)?.label ?? field}{guarded ? <span className="dt-weak"> (you confirm it before the start)</span> : null}</> : <><span className="dt-bad">Unmapped</span>{asks ? <span className="dt-weak"> {unmatchedWords(asks.label, draft.mode)}</span> : null}</>}</td>
                <th scope="row">{column}</th>
                {[0, 1, 2].map((i) => <td key={i}>{samples[i] ?? ''}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
      {picked ? <FieldPicker object={draft.object!} column={picked.column} samples={samplesOf(picked.column)} fields={fields.fields} mapping={draft.mapping} onReload={onReloadFields} onPick={(field) => map(picked.column, field)} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

/** Mappings kept by name, such as "Trade show list", for the next file with the same columns. */
function SavedMaps({ draft, view, fields, onChange }: Pick<MapStepProps, 'draft' | 'view' | 'fields' | 'onChange'>) {
  const api = useDataApi();
  const toast = useToast();
  const maps = useLoad(`import maps ${draft.object}`, () => api.maps(draft.object!));
  const [asked, setAsked] = useState<'save' | ImportMap | null>(null);
  const [name, setName] = useState('');
  const { busy, error, clear, run } = useRequest();
  const chosen = maps.data?.find((m) => m.name === draft.savedMap) ?? null;
  const same = maps.data?.find((m) => m.name.toLowerCase() === name.trim().toLowerCase());
  const close = (): void => { setAsked(null); clear(); };
  const use = (id: string | null): void => {
    const map = maps.data?.find((m) => m.id === id);
    if (map) onChange({ savedMap: map.name, mapping: applySaved(map.mapping, view.columns, fields.fields) });
    else onChange({ savedMap: null });
  };
  const save = (): void => void run(async () => {
    const saved = await api.saveMap({ object: draft.object!, name: name.trim(), mapping: draft.mapping });
    onChange({ savedMap: saved.name });
    maps.reload();
    setAsked(null);
    toast({ variant: 'success', title: `The mapping "${saved.name}" was saved.` });
  });
  const remove = (map: ImportMap): void => void run(async () => {
    await api.removeMap(map.id);
    if (draft.savedMap === map.name) onChange({ savedMap: null });
    maps.reload();
    setAsked(null);
  });
  return (
    <div className="dt-maps">
      <Combobox label="Saved Mapping" noneOption options={(maps.data ?? []).map((m) => ({ value: m.id, label: m.name }))} value={chosen?.id ?? null} error={maps.error} onChange={use} />
      <Button onClick={() => { setName(draft.savedMap ?? ''); setAsked('save'); }}>Save Mapping</Button>
      {chosen && !chosen.locked ? <Button variant="base" onClick={() => setAsked(chosen)}>Delete This Mapping</Button> : null}
      {asked === 'save' ? (
        <Modal title="Save Mapping" onClose={close} requiredNote footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy || !name.trim()} onClick={save}>Save</Button></>}>
          {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
          <Input label="Mapping Name" required autoFocus maxLength={80} value={name} hint={same?.locked ? 'Another person saved a mapping with this name. Give yours another name.' : same ? 'There is a mapping with this name. It will be replaced.' : 'For example "Trade show list".'} onChange={setName} />
        </Modal>
      ) : asked ? (
        <ConfirmModal title="Delete Mapping" confirmLabel="Delete" busy={busy} onCancel={close} onConfirm={() => remove(asked)}>
          {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
          <p>Are you sure you want to delete the mapping "{asked.name}"? Nothing that was imported with it changes.</p>
        </ConfirmModal>
      ) : null}
    </div>
  );
}
