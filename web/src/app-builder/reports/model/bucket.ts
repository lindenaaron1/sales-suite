import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { number, objects, text } from '../../../../../packages/platform/src/reports/body';
import { MOST } from './report';

/** One bucket as the window shows it. Numbers: everything up to `to`, above the bucket before it; the last has no end. */
export interface BucketRow { readonly label: string; readonly to: number | null; readonly values: readonly string[] }
export interface BucketDraft { readonly source: string; readonly label: string; readonly isNumber: boolean; readonly rows: readonly BucketRow[]; readonly blankAsZero: boolean; readonly useOther: boolean; readonly other: string }

export const newBucket = (source: string, label: string, isNumber: boolean): BucketDraft => ({
  source, label, isNumber, rows: isNumber ? [{ label: '', to: null, values: [] }, { label: '', to: null, values: [] }] : [{ label: '', to: null, values: [] }], blankAsZero: false, useOther: true, other: 'Other',
});

export function readBucket(item: JsonObject): BucketDraft {
  const isNumber = text(item['bucketType'])?.toLowerCase() === 'number';
  const rows = objects(item['values']).map((v): BucketRow => {
    const sources = objects(v['sourceValues']);
    return { label: text(v['value']) ?? '', to: number(sources[0]?.['to']), values: sources.flatMap((s) => { const own = s['sourceValue']; return Array.isArray(own) ? own.map(String) : typeof own === 'string' ? [own] : []; }) };
  });
  const other = text(item['otherBucketLabel']);
  return { source: text(item['sourceColumnName']) ?? '', label: text(item['masterLabel']) ?? '', isNumber, rows, blankAsZero: text(item['nullTreatment']) === 'z', useOther: item['useOther'] === true || (item['useOther'] === undefined && other !== null), other: other ?? 'Other' };
}

export const writeBucket = (name: string, d: BucketDraft): JsonObject => ({
  developerName: name, masterLabel: d.label.trim(), bucketType: d.isNumber ? 'number' : 'text', sourceColumnName: d.source, nullTreatment: d.isNumber && d.blankAsZero ? 'z' : 'n',
  useOther: !d.isNumber && d.useOther, otherBucketLabel: !d.isNumber && d.useOther ? d.other.trim() || 'Other' : null,
  values: d.rows.map((r, i) => {
    const from = i === 0 ? null : d.rows[i - 1]!.to;
    const to = i === d.rows.length - 1 ? null : r.to;
    return { value: r.label.trim(), sourceValues: d.isNumber ? [{ ...(from !== null && { from: String(from) }), ...(to !== null && { to: String(to) }) }] : r.values.map((sourceValue) => ({ sourceValue })) };
  }),
});

/** What stops the window from closing, or null. */
export function bucketProblem(d: BucketDraft): string | null {
  if (!d.source) return 'Choose the field to put in buckets.';
  if (!d.label.trim()) return 'Give the bucket field a name.';
  if (d.rows.length === 0) return 'Add a bucket.';
  if (d.rows.length > MOST.bucketValues) return `A bucket field can have at most ${MOST.bucketValues} buckets.`;
  if (d.rows.some((r) => !r.label.trim())) return 'Give every bucket a name.';
  if (d.isNumber) {
    const ends = d.rows.slice(0, -1).map((r) => r.to);
    if (ends.some((e) => e === null)) return 'Give every range its end.';
    if (ends.some((e, i) => i > 0 && e! <= ends[i - 1]!)) return 'Every range must end above the one before it.';
    return null;
  }
  if (d.rows.some((r) => r.values.length === 0)) return 'Put at least one value in every bucket.';
  const all = d.rows.flatMap((r) => r.values.map((v) => v.toLowerCase()));
  return new Set(all).size < all.length ? 'A value can be in one bucket only.' : null;
}
