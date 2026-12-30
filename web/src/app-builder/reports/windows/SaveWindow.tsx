import { useState } from 'react';
import type { Design, JsonObject } from '../../../../../packages/platform/src/contracts';
import { text } from '../../../../../packages/platform/src/reports/body';
import { Button, Combobox, InlineAlert, Input, Modal, Textarea, useToast } from '../../../ui';
import { apiNameFrom, apiNameProblem } from '../../designs/names';
import { useRequest } from '../../designs/windows';
import { useFolders, useFormReportApi, type ReportApi, type ReportItemKind } from '../api';
import { useAskToClose, useDiffers } from '../../frame/leave';

export const WORDS = {
  report: { one: 'Report', folderKind: 'reportFolder', title: 'name' },
  dashboard: { one: 'Dashboard', folderKind: 'dashboardFolder', title: 'title' },
} as const;
const NONE = ' none';

/** The words of a design are kept twice: as its label, and in its body. */
export const withWords = (kind: ReportItemKind, body: JsonObject, words: { readonly label: string; readonly description: string; readonly folder: string | null }): JsonObject =>
  ({ ...body, [WORDS[kind].title]: words.label, description: words.description, folder: words.folder });

/** Checks a body with the engine and saves it. `design` null makes a new one. */
export async function saveItem(api: ReportApi, kind: ReportItemKind, item: { readonly design: Design | null; readonly name: string; readonly label: string; readonly body: JsonObject; readonly over?: number }): Promise<Design> {
  const wrong = (await api.validate(kind, item.body)).filter((p) => p.severity === 'error');
  if (wrong.length > 0) throw new Error(wrong.map((p) => p.message).join(' '));
  const request = { kind, name: item.name, label: item.label, body: item.body, summary: '' } as const;
  if (item.design) {
    return (await api.designs.save({ ...request, baseVersion: item.over ?? item.design.version })).design;
  }
  return (await api.designs.call<{ readonly design: Design }>('POST', '/builder/designs', { ...request, baseVersion: null })).design;
}

export interface FolderFieldProps {
  readonly kind: ReportItemKind;
  /** Null: in no folder. */
  readonly value: string | null;
  readonly onChange: (folder: string | null) => void;
  readonly disabled?: boolean;
}
export function FolderField({ kind, value, onChange, disabled }: FolderFieldProps) {
  const folders = useFolders(kind);
  const [making, setMaking] = useState(false);
  const own = folders.data ?? [];
  const options = [{ value: NONE, label: 'No folder' }, ...own.map((f) => ({ value: f.name, label: f.label }))];
  return (
    <div className="rp-folder-field">
      <Combobox label="Folder" required searchable disabled={disabled} options={value && !own.some((f) => f.name === value) ? [...options, { value, label: value }] : options} value={value ?? NONE} onChange={(v) => onChange(v === NONE ? null : v)} />
      {disabled ? null : <Button onClick={() => setMaking(true)}>New Folder</Button>}
      {making ? <FolderWindow kind={kind} onClose={() => setMaking(false)} onDone={(f) => { setMaking(false); folders.reload(); onChange(f.name); }} /> : null}
    </div>
  );
}

/** "New Folder" of the Reports and Dashboards tabs. */
export function FolderWindow({ kind, onClose, onDone }: { readonly kind: ReportItemKind; readonly onClose: () => void; readonly onDone: (folder: Design) => void }) {
  const api = useFormReportApi();
  const toast = useToast();
  const [label, setLabel] = useState('');
  const [own, setOwn] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const { busy, error, run } = useRequest();
  const name = own ?? apiNameFrom(label);
  const save = (): void => {
    setTried(true);
    if (!label.trim() || apiNameProblem(name)) return;
    void run(async () => {
      const { design } = await api.designs.create({ kind: WORDS[kind].folderKind, name, label: label.trim(), body: { label: label.trim(), accessType: 'Shared', folderShares: [] }, baseVersion: null, summary: 'Created' });
      toast({ variant: 'success', title: `The folder "${design.label}" was created.` });
      onDone(design);
    });
  };
  const { close } = useAskToClose(useDiffers(label, own), onClose);
  return (
    <Modal title="Create folder" requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={save}>Save</Button></>}>
      <div className="lb-form">
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        <Input label="Folder Label" required autoFocus value={label} maxLength={80} error={tried && !label.trim() ? 'Complete this field.' : null} onChange={setLabel} />
        <Input label="Folder Unique Name" required value={name} maxLength={80} error={tried ? apiNameProblem(name) : null} onChange={(v) => setOwn(v || null)} />
      </div>
    </Modal>
  );
}

export interface SaveWindowProps {
  readonly kind: ReportItemKind;
  readonly title: string;
  /** What is saved; its words are the start of the form. */
  readonly body: JsonObject;
  readonly start: { readonly label: string; readonly folder: string | null };
  /** Set: the design is saved under its own name ("Properties"); else a new one is made. */
  readonly design?: Design | null;
  readonly onClose: () => void;
  readonly onSaved: (design: Design) => void;
}
/** Save, Save As and Properties: the name, the unique name, the description and the folder. */
export function SaveWindow({ kind, title, body, start, design = null, onClose, onSaved }: SaveWindowProps) {
  const api = useFormReportApi();
  const toast = useToast();
  const [label, setLabel] = useState(start.label);
  const [own, setOwn] = useState<string | null>(design?.name ?? null);
  const [description, setDescription] = useState(text(body['description']) ?? '');
  const [folder, setFolder] = useState(start.folder);
  const [tried, setTried] = useState(false);
  const { busy, error, run } = useRequest();
  const name = own ?? apiNameFrom(label);
  const { one } = WORDS[kind];
  const save = (): void => {
    setTried(true);
    if (!label.trim() || apiNameProblem(name)) return;
    void run(async () => {
      const done = await saveItem(api, kind, { design, name, label: label.trim(), body: withWords(kind, body, { label: label.trim(), description: description.trim(), folder }) });
      toast({ variant: 'success', title: `${one} "${done.label}" was saved.` });
      saved();
      onSaved(done);
    });
  };
  const { close, saved } = useAskToClose(useDiffers(label, own, description, folder), onClose);
  return (
    <Modal title={title} requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={busy} onClick={save}>Save</Button></>}>
      <div className="lb-form">
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
        <Input label={`${one} Name`} required autoFocus value={label} maxLength={80} error={tried && !label.trim() ? 'Complete this field.' : null} onChange={setLabel} />
        <Input label={`${one} Unique Name`} required value={name} maxLength={80} disabled={design !== null} error={tried ? apiNameProblem(name) : null} onChange={(v) => setOwn(v || null)} />
        <Textarea label={`${one} Description`} value={description} maxLength={255} onChange={setDescription} />
        <FolderField kind={kind} value={folder} onChange={setFolder} />
      </div>
    </Modal>
  );
}
