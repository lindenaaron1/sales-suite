import type { FieldValue } from '../../../../packages/platform/src/contracts';
import { money } from '../../lib/money';
import { formatDate, formatDateTime, formatMulti, formatNumber, formatPercent, formatTime } from '../../ui';
import type { ExportView, ImportPlan, ImportPreviewRow, ImportView } from './api';

export const count = (n: number): string => formatNumber(n, 0);
/** "1 row", "25 rows". */
export const many = (n: number, one: string, more = `${one}s`): string => `${count(n)} ${n === 1 ? one : more}`;

export type Mode = ImportPlan['mode'];
export const MODES: readonly { readonly value: Mode; readonly label: string }[] = [
  { value: 'insert', label: 'Add new records' }, { value: 'update', label: 'Update existing records' }, { value: 'upsert', label: 'Add new and update existing records' },
];
export const modeWords = (mode: Mode): string => MODES.find((m) => m.value === mode)!.label;

export const BUSY: readonly ImportView['status'][] = ['previewing', 'backing-up', 'running', 'undoing'];
export const isBusy = ({ status }: Pick<ImportView, 'status'>): boolean => BUSY.includes(status);
/** Nothing was changed yet: the wizard can still go on with it. */
export const isOpen = ({ status }: Pick<ImportView, 'status'>): boolean => ['uploaded', 'planned', 'previewing', 'previewed'].includes(status);
/** Whether its counts and problems are results. Until the backup is done they are still the preview's. */
export const hasResults = (view: Pick<ImportView, 'status'>): boolean => !isOpen(view) && view.status !== 'backing-up';

type Tone = 'default' | 'success' | 'warning' | 'error';
export function importStatus({ status, cancelled, counts }: Pick<ImportView, 'status' | 'cancelled' | 'counts'>): { readonly label: string; readonly tone: Tone } {
  switch (status) {
    case 'uploaded': case 'planned': return { label: 'Not started', tone: 'default' };
    case 'previewing': return { label: 'Preview in progress', tone: 'default' };
    case 'previewed': return { label: 'Ready to start', tone: 'default' };
    case 'backing-up': return { label: 'Making the backup', tone: 'default' };
    case 'running': return { label: 'In Progress', tone: 'default' };
    case 'failed': return { label: 'Failed', tone: 'error' };
    case 'undoing': return { label: 'Undo in progress', tone: 'default' };
    case 'undone': return { label: 'Undone', tone: 'warning' };
    default: return cancelled ? { label: 'Stopped', tone: 'warning' } : counts && counts.failed > 0 ? { label: 'Completed with failures', tone: 'warning' } : { label: 'Completed', tone: 'success' };
  }
}

/** The object an import went into; one that was deleted since has no label any more. */
export const importedObject = (objects: readonly { readonly name: string; readonly labelPlural: string }[], name: string): string =>
  objects.find((o) => o.name === name)?.labelPlural ?? `${name} (deleted)`;

export const EXPORT_STATUS: Readonly<Record<ExportView['status'], string>> = { running: 'In Progress', done: 'Ready', failed: 'Failed', expired: 'Deleted after 48 hours' };

/** What becomes of a row; in the preview it has not happened yet. */
export const ROW_ACTIONS: Readonly<Record<ImportPreviewRow['action'], string>> = { create: 'Create', update: 'Update', unchanged: 'No change', failed: 'Fail' };

/** A stored value as a record page shows it. */
export function valueWords(value: FieldValue, type: string, timeZone: string): string {
  if (value === null || value === '') return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  switch (type) {
    case 'currency': return money(Number(value));
    case 'percent': return formatPercent(value);
    case 'double': case 'int': return formatNumber(value);
    case 'date': return formatDate(String(value));
    case 'datetime': return formatDateTime(String(value), timeZone);
    case 'time': return formatTime(String(value));
    case 'multipicklist': return formatMulti(String(value));
    default: return String(value);
  }
}

/** "1 minute 5 seconds" between two moments. */
export function lasted(from: string | null | undefined, to: string | null | undefined): string {
  if (!from || !to) return '';
  const seconds = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
  const minutes = Math.floor(seconds / 60);
  return [minutes > 0 && many(minutes, 'minute'), (minutes === 0 || seconds % 60 > 0) && many(seconds % 60, 'second')].filter(Boolean).join(' ');
}
