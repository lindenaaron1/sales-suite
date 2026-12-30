import { formatNumber, numberKind } from '../../../../../packages/platform/src/reports/format';

/** A number a chart works out itself, such as a place on an axis: money has two decimal places, everything else as many as it needs, up to two. A total of a report brings its own text. */
export function totalText(value: number | null, type: string): string {
  if (value === null) return '';
  const kind = numberKind(type);
  return formatNumber(value, kind, kind === 'currency' ? 2 : 0, 2);
}
export const countText = (n: number): string => n.toLocaleString('en-US');
