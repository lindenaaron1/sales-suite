import type { FieldType, FieldValue } from '../../contracts.js';
import { secondTimeName, wallClock } from '../../records/query/dates.js';

export interface ExportColumn {
  readonly label: string;
  /** The type of the values: a formula's result type, any other field's own. */
  readonly type: Exclude<FieldType, 'formula' | 'rollup'>;
  readonly scale?: number;
}

export interface ExportRow {
  readonly cells: readonly FieldValue[];
  /** A group heading or a total of a report. */
  readonly bold?: boolean;
  /** Cells that are something else than their column: the count of different percents is no percent. */
  readonly as?: Readonly<Record<number, ExportColumn>>;
}

export interface ExportTable {
  readonly name: string;
  readonly columns: readonly ExportColumn[];
  readonly rows: AsyncIterable<ExportRow>;
}

const DAY = 86_400_000;
const QUARTER = 900_000;
const offsets = new Map<string, number>();

/** How far a zone is ahead of UTC. It changes on the quarter of an hour at most, and an export asks for it a million times. */
function offsetOf(instant: number, timeZone: string): number {
  const quarter = Math.floor(instant / QUARTER);
  const key = `${timeZone} ${quarter}`;
  let offset = offsets.get(key);
  if (offset === undefined) {
    offset = wallClock(quarter * QUARTER, timeZone) - quarter * QUARTER;
    if (offsets.size > 50_000) offsets.clear();
    offsets.set(key, offset);
  }
  return offset;
}

export interface Shown {
  /** What a clock in the zone shows, as if it were UTC. */
  readonly wall: number;
  /** `CST`, only for the second of two equal times when the clocks go back. The import takes a time without it for the first. */
  readonly name: string | null;
}

/** An instant on the clock of a zone; null when the text is no date/time. */
function shownAt(iso: string, timeZone: string): Shown | null {
  const instant = Date.parse(iso);
  if (Number.isNaN(instant)) return null;
  const offset = offsetOf(instant, timeZone);
  const back = offsetOf(instant - DAY, timeZone) - offset;
  const first = instant - back;
  const isSecond = back > 0 && offsetOf(first, timeZone) === offset + back;
  return { wall: instant + offset, name: isSecond ? secondTimeName(instant, first, timeZone) : null };
}

/** `12/18/2026` */
export function dayText(day: string): string {
  const [, y, m, d] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(day) ?? [];
  return y ? `${Number(m)}/${Number(d)}/${y}` : day;
}

/** `12/18/2026 2:40 PM`, in the person's time zone, with seconds where there are any, so that the file can come back unchanged; `11/1/2026 1:30 AM CST` for the second 1:30 of that night. */
export function momentText(iso: string, timeZone: string): string {
  const shown = shownAt(iso, timeZone);
  if (shown === null) return iso;
  const at = new Date(shown.wall);
  const hour = at.getUTCHours();
  const seconds = at.getUTCSeconds() ? `:${String(at.getUTCSeconds()).padStart(2, '0')}` : '';
  return `${dayText(at.toISOString().slice(0, 10))} ${hour % 12 || 12}:${String(at.getUTCMinutes()).padStart(2, '0')}${seconds} ${hour < 12 ? 'AM' : 'PM'}${shown.name ? ` ${shown.name}` : ''}`;
}

/** Excel's own count of days since the end of 1899; null for what it can't count (before March 1900). */
export function daySerial(day: string): number | null {
  const at = Date.parse(`${day}T00:00:00Z`);
  const serial = (at - Date.UTC(1899, 11, 30)) / DAY;
  return serial >= 61 ? serial : null;
}

export function momentSerial(iso: string, timeZone: string): { readonly serial: number; readonly name: string | null } | null {
  const shown = shownAt(iso, timeZone);
  if (shown === null) return null;
  const serial = (shown.wall - Date.UTC(1899, 11, 30)) / DAY;
  return serial >= 61 ? { serial: Number(serial.toFixed(8)), name: shown.name } : null;
}

export function isNumeric(type: ExportColumn['type']): boolean {
  return type === 'currency' || type === 'double' || type === 'int' || type === 'percent';
}
