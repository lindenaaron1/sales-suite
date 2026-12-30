import type { DescribeView, RecordView, SessionView } from '../../../../packages/platform/src/api.js';

/** The fields a person can put into an e-mail, such as `{{{Recipient.FirstName}}}`. */
export interface MergeField { readonly token: string; readonly label: string }

const NOT_IN_MAIL = new Set(['id', 'reference', 'richtext']);
/** Text formulas may hold links and pictures for the page (Call, Call Status). */
const isMarkup = (f: DescribeView['fields'][number]): boolean => f.type === 'formula' && (f.resultType ?? 'string') === 'string';
const SENDER = [['Name', 'Name'], ['FirstName', 'First Name'], ['Email', 'Email']] as const;
const tokenOf = (path: string): string => `{{{${path}}}}`;

export function mergeFields(describe: DescribeView | null): readonly MergeField[] {
  const own = (describe?.fields ?? []).filter((f) => !NOT_IN_MAIL.has(f.type) && !isMarkup(f)).map((f) => ({ token: tokenOf(`Recipient.${f.name}`), label: `Recipient: ${f.label}` }));
  return [...own.sort((a, b) => a.label.localeCompare(b.label)), ...SENDER.map(([name, label]) => ({ token: tokenOf(`Sender.${name}`), label: `Sender: ${label}` }))];
}

const escape = (text: string): string => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Puts one record's values in place of the merge fields. A field that is empty, or that does not exist, leaves nothing. */
export function fillMerge(text: string, record: RecordView | null, user: Pick<SessionView['user'], 'name' | 'firstName' | 'email'>, html: boolean): string {
  const sender: Readonly<Record<string, string>> = { Name: user.name, FirstName: user.firstName, Email: user.email };
  return text.replace(/\{\{\{(Recipient|Sender)\.(\w+)\}\}\}/g, (_, whose: string, name: string) => {
    const value = (whose === 'Sender' ? sender[name] : record?.display[name]) ?? '';
    return html ? escape(value).replace(/\r?\n/g, '<br>') : value.replace(/\s+/g, ' ');
  });
}