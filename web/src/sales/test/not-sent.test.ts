import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { subscribedWords } from '../../app-builder/reports/model/subscription';
import { NO_SENDING, writtenWords } from '../composers/written';
import { deleteWords } from '../record/DeleteWindow';

const ROOT = path.resolve(import.meta.dirname, '../../../..').replaceAll('\\', '/') + '/';
const FOLDERS = ['web/src', 'apps/sales/src', 'apps/sales/seed', 'packages/platform/src'];
/** Tests, and the pages that only show what the components look like. */
const LEFT_OUT = /\/(?:test|testing|gallery)\/|\.test\.tsx?$/;

/** An e-mail and its sending in one sentence. "Send Email" as the name of an action is no such sentence: its description says what happens. */
const CLAIM = /\be-?mails?\b[^.]*\b(?:sent|sending|delivered|on its way)\b|\b(?:sent|sending|delivered)\b[^.]*\be-?mails?\b|\bactions really send\b|^Sending\b/i;
const DENIAL = /\b(?:sends no|never|not|nothing is|would have) (?:e-?mail|sent)\b/i;

/** The quoted words of a file and the plain words between its tags, without its comments. */
function wordsOf(source: string): readonly string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  return [...code.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`|>([^<>{}]+)</g)].map((m) => (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').replace(/\s+/g, ' ').trim());
}
const claims = (source: string): readonly string[] => wordsOf(source).filter((words) => CLAIM.test(words) && !DENIAL.test(words));

describe('this program sends no e-mail', () => {
  it('and no text of the pages, the server or the starting designs says that one was sent', () => {
    const files = FOLDERS.flatMap((folder) => readdirSync(path.join(ROOT, folder), { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile() && /\.(?:tsx?|json)$/.test(f.name)).map((f) => `${f.parentPath}/${f.name}`.replaceAll('\\', '/').slice(ROOT.length))).filter((f) => !LEFT_OUT.test(f));
    expect(files.length).toBeGreaterThan(500);
    expect(files.flatMap((f) => claims(readFileSync(path.join(ROOT, f), 'utf8')).map((words) => `${f}: ${words}`))).toEqual([]);
  }, 60_000);

  it('sees such a text', () => {
    for (const words of ['3 e-mails were sent.', 'Email sent.', 'You sent an email', 'Sending 1 of 3', 'The picture shows in the e-mail that is sent']) expect(claims(`const said = '${words}';`)).toEqual([words]);
    expect(claims('<p>Your e-mail was sent.</p>')).toEqual(['Your e-mail was sent.']);
    for (const words of ['This program sends no e-mail.', 'E-mails are only written down, never sent.', 'Send Email']) expect(claims(`const said = '${words}';`)).toEqual([]);
  });

  it('is said when several were written, when one of them could not be, and in the window', () => {
    expect(writtenWords(3, 0)).toEqual({ title: '3 e-mails were written down. This program sends no e-mail.', message: undefined });
    expect(writtenWords(1, 2)).toEqual({ title: '1 e-mail was written down. This program sends no e-mail.', message: '2 could not be written down.' });
    expect(NO_SENDING).toContain('This program sends no e-mail.');
  });

  it('is said to somebody who subscribes to an e-mail', () => {
    expect(subscribedWords(true, 'tomorrow at 8:00 AM')).toBe('You are subscribed. The next e-mail is written down tomorrow at 8:00 AM. This program sends no e-mail.');
    expect(subscribedWords(false, 'tomorrow at 8:00 AM')).toBe('The next refresh is due tomorrow at 8:00 AM.');
  });
});

describe('the question before a record is deleted', () => {
  it('says that its tasks and events go too, where a record has some', () => {
    for (const object of ['Account', 'Contact', 'Lead', 'Opportunity', 'Campaign']) expect(deleteWords(object, object)).toMatch(/\? Its tasks and events go to the Recycle Bin with it\.$/);
    expect(deleteWords('Account', 'Account')).toContain('Are you sure you want to delete this account?');
    expect(deleteWords('Task', 'Task')).toBe('Are you sure you want to delete this task?');
    expect(deleteWords('Job__c', 'Job', true)).toMatch(/\? Its tasks and events go to the Recycle Bin with it\.$/);
    expect(deleteWords('Job__c', 'Job', false)).toBe('Are you sure you want to delete this job?');
  });
});
