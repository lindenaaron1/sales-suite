import { useRef, useState } from 'react';
import { numberOf } from '../../../../packages/platform/src/page-engine/index.js';
import { Card, ConfirmModal, FileCard, FileDrop, formatDate, MenuButton, useArea, useToast, wallClock, toIsoDate } from '../../ui';
import { messageOf, type CrmFile } from '../api/client';
import { useChanges, useCrm, useLoad, useTellChanges } from '../api/context';
import { usePage } from '../page/context';
import type { ComponentProps, DrawnComponent } from '../page/types';
import { Answer } from '../ui/Stencil';

const SHOWN_IN_BROWSER = /\.(pdf|png|jpe?g|gif|webp|txt)$/i;
const FILES = 'ContentDocument';

/** Opens a file in a new tab when a browser can show it, and saves it otherwise. */
export function useOpenFile(): (file: Pick<CrmFile, 'id' | 'name'>, save?: boolean) => Promise<void> {
  const crm = useCrm();
  const toast = useToast();
  return async (file, save = !SHOWN_IN_BROWSER.test(file.name)) => {
    try {
      const content = await crm.fileContent(file.id);
      const url = content instanceof Blob ? URL.createObjectURL(content) : content.url;
      Object.assign(document.createElement('a'), { href: url, ...(save ? { download: file.name } : { target: '_blank', rel: 'noopener' }) }).click();
      if (content instanceof Blob) setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    }
  };
}

/** A record's files with the box to add more: the Files card, and the lower part of Notes & Attachments. */
export function useFiles(recordId: string, rows: number) {
  const crm = useCrm();
  const tell = useTellChanges();
  const toast = useToast();
  const { timeZone } = useArea();
  const open = useOpenFile();
  const files = useLoad(recordId, () => crm.files(recordId));
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const [removing, setRemoving] = useState<CrmFile | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  useChanges([{ object: FILES, id: recordId }], files.reload);
  const changed = (): void => tell([{ object: FILES, id: recordId }]);
  const add = async (list: readonly File[]): Promise<void> => {
    setBusy(true);
    try {
      for (const file of list) await crm.upload(recordId, file);
      toast({ variant: 'success', title: list.length === 1 ? `${list[0]!.name} was uploaded.` : `${list.length} files were uploaded.` });
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    } finally {
      setBusy(false);
      changed();
    }
  };
  const remove = async (file: CrmFile): Promise<void> => {
    setRemoving(null);
    try {
      await crm.fileRemove(file.id);
      toast({ variant: 'success', title: `${file.name} was deleted.` });
      changed();
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    }
  };
  const count = files.data?.length ?? 0;
  const day = (at: string): string => { const wall = wallClock(at, timeZone); return wall ? formatDate(toIsoDate(wall.date)) : ''; };
  const drawn = (
    <>
      <div className="dl-files">
        <Answer of={files}>{(list) => (all ? list : list.slice(0, rows)).map((f) => (
          <FileCard key={f.id} name={f.name} size={f.bytes} date={day(f.createdAt)} onOpen={() => void open(f)}
            actions={[{ id: 'download', label: 'Download', onSelect: () => void open(f, true) }, { id: 'delete', label: 'Delete', onSelect: () => setRemoving(f) }]} />
        ))}</Answer>
        <FileDrop multiple disabled={busy} onFiles={(list) => void add(list)} choose={input} />
      </div>
      {removing && <ConfirmModal title="Delete File" confirmLabel="Delete" destructive onCancel={() => setRemoving(null)} onConfirm={() => void remove(removing)}>Are you sure you want to delete {removing.name}?</ConfirmModal>}
    </>
  );
  return { count, drawn, choose: () => input.current?.click(), footer: count > rows && !all ? <button type="button" className="slds-button" onClick={() => setAll(true)}>View All</button> : undefined };
}

export function FilesCard({ recordId, rows, title = 'Files' }: { readonly recordId: string; readonly rows: number; readonly title?: string }) {
  const files = useFiles(recordId, rows);
  return (
    <Card flush title={`${title} (${files.count})`} icon="standard:file" footer={files.footer}
      actions={<MenuButton label={`Show actions for ${title}`} icon="utility:down" variant="border-filled" size="small" items={[{ id: 'add', label: 'Add Files', onSelect: files.choose }]} />}>
      {files.drawn}
    </Card>
  );
}

function Files({ component }: ComponentProps) {
  const { record, made } = usePage();
  return !record || made ? <Card title="Files (0)" icon="standard:file"><FileDrop disabled onFiles={() => undefined} /></Card> : <FilesCard recordId={record.id} rows={numberOf(component, 'rowsToDisplay') || 6} />;
}

export const FILES_COMPONENT: DrawnComponent = { name: 'forceContent:relatedFiles', draw: Files };
