import { useId, useRef, useState, type RefObject } from 'react';
import { cx } from '../core/cx';
import { Icon, isIconName, type IconName } from '../icons/Icon';
import { ButtonIcon } from './buttons';
import { MenuButton, type MenuEntry } from './menu';

const TYPES: Record<string, string> = { doc: 'word', docx: 'word', xls: 'excel', xlsx: 'excel', ppt: 'ppt', pptx: 'ppt', jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', htm: 'html', md: 'txt', wav: 'audio', mp3: 'audio', mov: 'video', eml: 'attachment' };
export function fileIcon(name: string): IconName {
  const end = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  const icon = `doctype:${TYPES[end] ?? end}`;
  return isIconName(icon) ? icon : 'doctype:unknown';
}
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let n = bytes;
  let u = -1;
  do { n /= 1024; u += 1; } while (n >= 1024 && u < units.length - 1);
  return `${n < 10 ? n.toFixed(1).replace(/\.0$/, '') : Math.round(n)}${units[u]}`;
}

export interface FileCardProps {
  readonly name: string;
  readonly size?: number;
  /** "Dec 15, 2026" */
  readonly date?: string;
  readonly href?: string;
  readonly onOpen?: () => void;
  readonly actions?: readonly MenuEntry[];
  readonly onRemove?: () => void;
}

/** One file: its type's icon, its name, date, size and kind. */
export function FileCard({ name, size, date, href, onOpen, actions, onRemove }: FileCardProps) {
  const kind = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return (
    <div className="sf-file">
      <Icon name={fileIcon(name)} />
      <div className="sf-file-text">
        {href || onOpen ? <a href={href ?? '#'} className="slds-truncate" title={name} onClick={(e) => { if (onOpen) { e.preventDefault(); onOpen(); } }}>{name}</a> : <span className="slds-truncate" title={name}>{name}</span>}
        <span className="slds-text-color_weak">{[date, size === undefined ? null : fileSize(size), kind].filter(Boolean).join(' • ')}</span>
      </div>
      {actions?.length ? <MenuButton icon="utility:down" size="x-small" label={`More options for ${name}`} items={actions} /> : null}
      {onRemove ? <ButtonIcon icon="utility:close" label={`Remove ${name}`} size="small" onClick={onRemove} /> : null}
    </div>
  );
}

export interface FileDropProps {
  readonly label?: string;
  /** ".csv,.xlsx" */
  readonly accept?: string;
  readonly multiple?: boolean;
  readonly disabled?: boolean;
  readonly onFiles: (files: File[]) => void;
  /** For a menu entry elsewhere that opens the same file window: `choose.current?.click()`. */
  readonly choose?: RefObject<HTMLInputElement | null>;
}

/** The "Upload Files" button with "or drop files". */
export function FileDrop({ label = 'Upload Files', accept, multiple, disabled, onFiles, choose }: FileDropProps) {
  const id = useId();
  const [over, setOver] = useState(false);
  const own = useRef<HTMLInputElement | null>(null);
  const input = choose ?? own;
  const give = (files: FileList | null): void => {
    const list = [...(files ?? [])];
    if (list.length && !disabled) onFiles(multiple ? list : list.slice(0, 1));
    if (input.current) input.current.value = '';
  };
  return (
    <div className={cx('slds-file-selector slds-file-selector_files sf-file-drop', over && 'slds-has-drag-over')}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); give(e.dataTransfer.files); }}>
      <input ref={input} id={id} type="file" className="slds-file-selector__input slds-assistive-text" accept={accept} multiple={multiple} disabled={disabled} onChange={(e) => give(e.target.files)} />
      <label className="slds-file-selector__body" htmlFor={id}>
        <span className="slds-file-selector__button slds-button slds-button_neutral"><Icon name="utility:upload" size="x-small" variant="inherit" className="slds-m-right_x-small" />{label}</span>
        <span className="slds-file-selector__text">{over ? 'Drop to upload' : 'Or drop files'}</span>
      </label>
    </div>
  );
}
