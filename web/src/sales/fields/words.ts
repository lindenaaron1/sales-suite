import type { RecordView } from '../../../../packages/platform/src/api.js';

const TAG = /<\/?[a-z!](?:"[^"]*"|'[^']*'|[^'">])*>/gi;
const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** What a value that is HTML says, for places that can only show words, such as the text under the mouse. */
export function wordsOf(html: string): string {
  const plain = (text: string): string => text
    .replace(TAG, '')
    .replace(/&(?:#(\d{1,6})|(amp|lt|gt|quot|apos|nbsp));/g, (_, code: string | undefined, name: string) => (code ? String.fromCodePoint(Number(code)) : NAMED[name]!))
    .replace(/[^\S\n]+/g, ' ').trim();
  const words = plain(html.replace(/<br\s*\/?>|<\/(?:p|div|li|tr|h[1-6])>/gi, '\n'));
  // A formula that is only a picture says what the picture's own text says.
  return words || [...html.matchAll(/<img\b[^>]*?\balt="([^"]*)"/gi)].map(([, alt]) => plain(alt!)).join(' ');
}

export const isHtml = (record: Pick<RecordView, 'html'>, path: string): boolean => record.html?.includes(path) === true;

/** A record's value in words only. */
export function wordsAt(record: Pick<RecordView, 'display' | 'html'>, path: string): string {
  const text = record.display[path] ?? '';
  return isHtml(record, path) ? wordsOf(text) : text;
}
