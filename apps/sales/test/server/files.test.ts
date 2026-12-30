import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanHtml, textOfHtml } from '../../src/server/core/clean-html.js';
import { folderStorage } from '../../src/server/files/storage.js';
import { readMultipart } from '../../src/server/http/multipart.js';
import { MONDAY, serverWorld, type ServerWorld } from './world.js';

describe('html that a person sends', () => {
  it('keeps what the editor makes', () => {
    const made = '<p align="center">Hello <b>you</b> &amp; <i>me</i><br><a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">a link</a></p>';
    expect(cleanHtml(made)).toBe(made);
    expect(cleanHtml(cleanHtml(made))).toBe(made);
    expect(textOfHtml('<p>One</p><p>Two &lt;3</p>')).toBe('One\nTwo <3');
  });

  it('keeps every heading the editor offers, each a line of its own', () => {
    const made = [1, 2, 3, 4, 5, 6].map((n) => `<h${n}>Heading ${n}</h${n}>`).join('');
    expect(cleanHtml(made)).toBe(made);
    expect(textOfHtml(made)).toBe('Heading 1\nHeading 2\nHeading 3\nHeading 4\nHeading 5\nHeading 6');
  });

  it.each([
    '<script>x()</script>', '<img src=x onerror=x()>', '<a href="javascript:x()">a</a>', '<a href="java\tscript:x()">a</a>', '<a href="&#106;avascript:x()">a</a>', '<svg><script>x()</script></svg>', '<iframe src="https://x"></iframe>',
    '<p style="background:url(javascript:x())">a</p>', '<<script>script>x()</script>', '<style>*{}</style>', '<img src="data:text/html;base64,AAAA">', '<form action="https://x"><input></form>', '<!--<script>x()</script>-->', '<a href="//evil.example.com">a</a>',
    '<p title="><script>x()</script>">', '<textarea><script>x()</script></textarea>', '<math><mtext><script>x()</script></mtext></math>',
  ])('takes the harm out of %s', (html) => {
    expect(cleanHtml(html)).not.toMatch(/<script|<svg|<iframe|<style|<form|<input|onerror=|javascript:|href="\/\/|data:text|style=/i);
  });

  it('closes what was left open, so the text around it stays whole', () => {
    expect(cleanHtml('<div><b>a')).toBe('<div><b>a</b></div>');
    expect(cleanHtml('a</div></td>')).toBe('a');
    expect(cleanHtml('1 < 2 <')).toBe('1 &lt; 2 &lt;');
  });

  /**
   * The server does one thing at a time: a text that takes long holds up everybody. The number of pieces doubles from a few on, so
   * that a slow way fails here within seconds, with the name of its test, and doesn't hold the tests up for hours.
   */
  const quickly = (work: (times: number) => void, most: number): void => {
    for (let times = 25; times < most * 2; times *= 2) {
      const pieces = Math.min(times, most);
      const start = performance.now();
      work(pieces);
      expect(performance.now() - start, `milliseconds for ${pieces} pieces`).toBeLessThan(2_000);
    }
  };
  it.each([
    ['tags that never end', '<a'], ['a tag with a long name', '<aaaaaaaa'.repeat(2)], ['quotes that are never closed', '<a "<a\' '], ['ends of a script that never end', '</script '], ['many open tags', '<b></i>'], ['comments', '<!--'], ['spaces', ' '], ['fixed spaces', '\u00a0'],
  ])('is quick with %s', (_, piece) => {
    // Without a ">" behind it: one would end the first of them.
    quickly((times) => { textOfHtml(`<p>a${piece.repeat(times)}b`); }, Math.ceil(500_000 / piece.length));
  });

  it.each<[string, number, (times: number) => string]>([
    ['a name', 500_000, (n) => `<${'a'.repeat(n)}`], ['a script', 50_000, (n) => `<script>${'</script '.repeat(n)}`], ['a list of tags', 60_000, (n) => '<b>'.repeat(n) + '</i>'.repeat(n)],
  ])('is quick with %s without an end', (_, most, html) => {
    quickly((times) => { cleanHtml(html(times)); }, most);
  });

  it('keeps a text whole that is full of broken marks, and lets no tag out of it', () => {
    const made = cleanHtml(`${'x <y '.repeat(150)}<script>x()</script>`);
    expect(made).toBe(`${'x &lt;y '.repeat(150)}&lt;script&gt;x()&lt;/script&gt;`);
  });
});

describe('uploads', () => {
  const body = (...lines: string[]): Buffer => Buffer.from(lines.join('\r\n'), 'latin1');

  it('reads the file and the fields, and refuses what is cut off', () => {
    const whole = body('--b', 'Content-Disposition: form-data; name="recordId"', '', 'x', '--b', 'Content-Disposition: form-data; name="file"; filename="C:\\a\\..\\plan %22one%22.pdf"', 'Content-Type: application/pdf', '', 'line\r\n--c', '--b--', '');
    const { file, fields } = readMultipart(whole, 'multipart/form-data; boundary=b');
    expect(fields).toEqual({ recordId: 'x' });
    expect(file).toMatchObject({ name: 'plan one.pdf', contentType: 'application/pdf' });
    expect(file!.bytes.toString()).toBe('line\r\n--c');
    expect(() => readMultipart(whole.subarray(0, whole.length - 10), 'multipart/form-data; boundary=b')).toThrow('could not be read');
    expect(() => readMultipart(whole, 'multipart/form-data')).toThrow('could not be read');
  });

  let world: ServerWorld;
  beforeAll(async () => { world = await serverWorld({ leads: 3 }); }, 180_000);
  afterAll(() => world.close());

  it('hangs tasks, events, files, notes, posts and labels on a record of an object made in the Builder', async () => {
    const object = async (name: string, allowActivities: boolean): Promise<string> => {
      const made = await world.call('POST', '/builder/objects', { name: `${name}__c`, label: name, pluralLabel: `${name}s`, nameField: { label: 'Name', type: 'Text' }, allowActivities });
      expect(made.status, JSON.stringify(made.body)).toBe(200);
      return (await world.call('POST', `/records/${name}__c`, { values: { Name: `One ${name}` } })).body.id;
    };
    const [machine, plain] = [await object('Machine', true), await object('Shelf', false)];
    const save = (what: string, values: object) => world.call('POST', `/records/${what}`, { values });
    const hour = (h: number): string => new Date(MONDAY.getTime() + (24 + h) * 3_600_000).toISOString();
    for (const [record, activities] of [[machine, 200], [plain, 400]] as const) {
      expect((await save('Task', { Subject: 'Oil it', WhatId: record })).status).toBe(activities);
      expect((await save('Event', { Subject: 'Inspection', WhatId: record, StartDateTime: hour(0), EndDateTime: hour(1) })).status).toBe(activities);
      expect((await save('Note', { Title: 'Runs well', ParentId: record })).status).toBe(200);
      expect((await world.upload('/files', 'manual.txt', Buffer.from('x'), { recordId: record })).status).toBe(200);
      expect((await world.call('GET', `/files?recordId=${record}`)).body).toMatchObject([{ name: 'manual.txt' }]);
      const label = (await save('UserDefinedLabel', { Name: `Label ${record}` })).body.id;
      expect((await save('UserDefinedLabelAssignment', { LabelId: label, RecordId: record })).status).toBe(200);
    }
    expect((await world.call('GET', `/activities/${machine}`)).body.upcoming.map((i: { subject: string }) => i.subject).sort()).toEqual(['Inspection', 'Oil it']);
    const page = async (name: string) => JSON.stringify((await world.call('GET', `/builder/designs/page/${name}_Record_Page`)).body.body);
    expect([(await page('Machine')).includes('activityPanel'), (await page('Shelf')).includes('activityPanel')]).toEqual([true, false]);
    const mail = await world.call('POST', '/emails', { relatedTo: plain, to: ['dana@example.com'], subject: 'Hello', html: '<p>Hi</p>' });
    expect([mail.status, mail.body.message]).toEqual([400, expect.stringContaining('can\'t be kept on this record')]);
  });

  it('says of an e-mail in the timeline that it was written, not that it was sent', async () => {
    const lead = await world.lead(2);
    const mail = await world.call('POST', '/emails', { relatedTo: lead, to: ['dana@example.com'], subject: 'Hello', html: '<p>Hi</p>' });
    expect([mail.status, mail.body.toast?.title]).toEqual([200, 'E-mail written down. This program sends no e-mail.']);
    const seen = JSON.stringify((await world.call('GET', `/activities/${lead}`)).body);
    expect(seen).toContain('You wrote an email');
    expect(seen).not.toMatch(/sent an e-?mail/i);
  });

  it('shows only pictures, PDF and plain text in the window, and gives everything else as a download', async () => {
    const recordId = await world.lead(1);
    const kind = async (name: string, type: string): Promise<unknown[]> => {
      const { body } = await world.upload('/files', name, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>'), { recordId }, type);
      const { headers } = await world.call('GET', `/files/${body.id}/content`);
      return [headers['content-type'], String(headers['content-disposition']).split(';')[0]];
    };
    for (const type of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', 'text/javascript', 'TEXT/HTML', 'text/html; charset=utf-8']) expect(await kind('page.html', type), type).toEqual(['application/octet-stream', 'attachment']);
    expect(await kind('note.txt', 'text/plain')).toEqual([expect.stringMatching(/^text\/plain/), 'inline']);
  });

  it('keeps no part of a file that is too large', async () => {
    const uploadId = randomUUID();
    const bytes = Buffer.alloc(9 * 1024 * 1024, 1);
    const status: number[] = [];
    for (let part = 1; part <= 6; part++) status.push((await world.upload('/files', 'huge.bin', bytes, { uploadId, part: String(part), parts: '7' })).status);
    expect(status).toEqual([200, 200, 200, 200, 200, 400]);
    expect((await world.core.db.query('SELECT 1 FROM crm_upload_parts')).rows).toEqual([]);
  });

  it('keeps a file on a record, and lets it be deleted', async () => {
    const recordId = await world.lead();
    const added = await world.upload('/files', 'plan.html', Buffer.from('<script>x()</script>'), { recordId });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect((await world.call('GET', `/files?recordId=${recordId}`)).body).toMatchObject([{ name: 'plan.html', bytes: 20, createdBy: 'Owner' }]);
    const content = await world.call('GET', `/files/${added.body.id}/content`);
    expect(content.bytes.toString()).toBe('<script>x()</script>');
    expect(content.headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'content-security-policy': expect.stringContaining("default-src 'none'") });
    expect((await world.call('DELETE', `/files/${added.body.id}`)).status).toBe(200);
    expect((await world.call('GET', `/files?recordId=${recordId}`)).body).toEqual([]);
  });

  it('puts a file together from its parts, in whatever order they come', async () => {
    const uploadId = randomUUID();
    const part = (n: number, text: string) => world.upload('/files', 'big.txt', Buffer.from(text), { uploadId, part: String(n), parts: '3' });
    expect((await part(3, 'three')).body).toEqual({ uploadId, received: 1, parts: 3 });
    expect((await part(1, 'one ')).body).toMatchObject({ received: 2 });
    expect((await part(1, 'one ')).body).toMatchObject({ received: 2 });
    const { body: file } = await part(2, 'two ');
    expect((await world.call('GET', `/files/${file.id}/content`)).bytes.toString()).toBe('one two three');
    expect((await world.core.db.query('SELECT 1 FROM crm_upload_parts')).rows).toEqual([]);
  });

  it('exports a report as the person changed it on the screen', async () => {
    const report = 'Open_Leads_by_Status';
    const { body } = (await world.call('GET', `/reports/${report}/design`)).body;
    const changed = { ...body, columns: [{ field: 'Company' }], filter: { criteriaItems: [{ column: 'NumberOfEmployees', operator: 'equals', value: '1' }] }, showDetails: true };
    const exported = async (source: object): Promise<string> => {
      const started = await world.call('POST', '/data/exports', { source, columns: 'visible', format: 'csv', reportLayout: 'details' });
      expect(started.status, JSON.stringify(started.body)).toBe(200);
      await world.core.data.exports.finished(started.body.id);
      const file = await world.call('GET', `/data/exports/${started.body.id}/file`);
      expect(file.status, JSON.stringify(file.body)).toBe(200);
      return file.bytes.toString();
    };
    expect((await exported({ report, body: changed })).split(/\r?\n/).length).toBeLessThan((await exported({ report })).split(/\r?\n/).length);
    expect((await world.call('POST', '/data/exports', { source: { report, body: { ...body, reportType: 'Note' } }, columns: 'visible', format: 'csv' })).status).toBe(400);
  });

  it('refuses a file that is too large for one request', async () => {
    expect((await world.upload('/files', 'big.bin', Buffer.alloc(10 * 1024 * 1024))).status).toBe(413);
  });
});

describe('the folder with the files', () => {
  it('keeps what it is given under a key, and nothing outside itself', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'made up f\u00efles '));
    try {
      const storage = folderStorage(folder);
      const id = randomUUID();
      await storage.put(`files/${id}`, Buffer.from('hello'));
      expect(await readdir(folder)).toEqual([id]);
      expect(Buffer.from((await folderStorage(folder).get(`files/${id}`))!).toString()).toBe('hello');
      for (const wrong of ['../outside', `files/../${id}`, 'files/one.txt']) await expect(storage.put(wrong, Buffer.from('x'))).rejects.toThrow('not a storage key');
      expect([await storage.olderThan(new Date(0)), await storage.olderThan(new Date(Date.now() + 60_000))]).toEqual([[], [`files/${id}`]]);
      await storage.remove(`files/${id}`);
      expect([await storage.get(`files/${id}`), await readdir(folder)]).toEqual([null, []]);
    } finally {
      await rm(folder, { recursive: true });
    }
  });
});
