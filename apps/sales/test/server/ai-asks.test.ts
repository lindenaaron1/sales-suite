import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiAsk } from '@sales-suite/platform/api';
import { AiAsks } from '../../src/server/core/ai-asks.js';
import { PORT, fromPage, serverWorld, type ServerWorld } from './world.js';

/** What an AI program does only after its person's yes at the bell. */
let world: ServerWorld;
const D = '/builder/designs';
const good = async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await world.call(method, path, body, fromPage(method));
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 400)}`).toBe(200);
  return answer.body;
};
const asks = (): Promise<readonly AiAsk[]> => good('GET', '/ai/asks');
const say = async (yes: boolean): Promise<string> => {
  const [ask, ...others] = await asks();
  expect(others).toEqual([]);
  expect(await good('POST', '/ai/asks', { id: ask!.id, yes })).toEqual([]);
  return ask!.text;
};
const WAITS = { status: 403, body: { message: expect.stringContaining('Nothing was changed yet: your person has to say yes first.') } };

beforeAll(async () => {
  world = await serverWorld({ leads: 0 });
  await good('POST', '/builder/objects', { name: 'Boat__c', label: 'Boat', pluralLabel: 'Boats', nameField: { type: 'Text', label: 'Boat Name' } });
  for (const [name, body] of [['Notes', { type: 'Html', length: 5000 }], ['Code', { type: 'Text', length: 40 }], ['Plain', { type: 'Html', length: 5000 }]] as const) {
    await good('POST', '/builder/fields/Boat__c', { name: `${name}__c`, label: name, body: { label: name, ...body } });
  }
  expect((await world.call('PUT', '/ai', { mode: 'records' }, { origin: `http://127.0.0.1:${PORT}` })).status).toBe(200);
  const values = [
    { Name: 'A', Notes__c: '<p>See <a href="https://example.com/contract">the <b>contract</b></a></p>', Plain__c: '<p>One</p><p>Two</p>' },
    { Name: 'B', Notes__c: '<p><b>Bold</b></p>', Code__c: 'X-7' }, { Name: 'C', Notes__c: '<p>Only words</p>' }, { Name: 'D' },
  ];
  for (const v of values) await good('POST', '/records/Boat__c', { values: v });
}, 180_000);
afterAll(() => world.close());

const fieldChange = async (field: string, body: object) => {
  const { label, version } = await good('GET', `${D}/field/Boat__c.${field}`);
  return [`${D}/field/Boat__c.${field}`, { label, body: { label, ...body }, baseVersion: version }] as const;
};
const boats = async (field: string): Promise<unknown[]> => (await good('POST', '/query', { object: 'Boat__c', fields: ['Name', field], sort: [{ field: 'Name', direction: 'asc' }] })).records.map((r: { values: Record<string, unknown> }) => r.values[field] ?? null);

describe('the change of a rich text field into plain text', () => {
  const LOSS = '2 records would lose bold text, the addresses of links or other formatting. The words stay.';

  it('tells the person how many records lose formatting or the address of a link', async () => {
    const [path, change] = await fieldChange('Notes__c', { type: 'LongTextArea', length: 5000, visibleLines: 3 });
    const asked = await world.call('PUT', path, change);
    expect([asked.status, asked.body.message]).toEqual([400, LOSS]);
    expect(await good('POST', '/builder/fields/Boat__c/Notes__c/preview-change', { body: change.body })).toMatchObject({ lost: 2, warning: LOSS });
    // Paragraphs become lines: nothing is lost.
    expect((await good('POST', '/builder/fields/Boat__c/Plain__c/preview-change', { body: change.body })).lost).toBe(0);
  });

  it('waits for the yes when an AI program makes it, whatever it says itself, and the yes is for this one change', async () => {
    const [path, change] = await fieldChange('Notes__c', { type: 'LongTextArea', length: 5000, visibleLines: 3 });
    for (const more of [{}, { confirmDataLoss: true }]) expect(await world.ai('PUT', path, { ...change, ...more })).toMatchObject(WAITS);
    expect((await world.ai('PUT', path, change)).body.message).toContain(LOSS);
    expect(await boats('Notes__c')).toContain('<p><b>Bold</b></p>');

    // Only the person's page reads and answers the question.
    const [ask] = await asks();
    expect(await world.ai('GET', '/ai/asks')).toMatchObject({ status: 403 });
    expect(await world.ai('POST', '/ai/asks', { id: ask!.id, yes: true })).toMatchObject({ status: 403 });
    // Nor does a program that says nothing about itself. An origin of another site was refused before.
    const NOT_A_PAGE = { status: 403, body: { message: expect.stringContaining('Only a page of Sales Suite does this') } };
    for (const headers of [undefined, { 'sec-fetch-site': 'none' }]) expect(await world.call('GET', '/ai/asks', undefined, headers)).toMatchObject(NOT_A_PAGE);
    for (const headers of [undefined, { 'sec-fetch-site': 'same-origin' }]) expect(await world.call('POST', '/ai/asks', { id: ask!.id, yes: true }, headers)).toMatchObject(NOT_A_PAGE);
    expect(await world.ai('PUT', path, change)).toMatchObject(WAITS);
    const about = (length: string) => `Your AI wants to change the field "Notes" (Boat__c.Notes__c).\nNow it is: Text Area (Rich), 5,000 letters. Then it would be: Text Area (Long), ${length} letters.`;
    expect(await say(true)).toBe(`${about('5,000')}\n${LOSS}`);

    // Another change of the same field is another question.
    expect(await world.ai('PUT', path, { ...change, body: { ...change.body, length: 300 } })).toMatchObject(WAITS);
    expect(await say(false)).toContain(about('300'));
    expect((await world.ai('PUT', path, { ...change, body: { ...change.body, length: 300 } })).body.message).toContain('your person said no');
    expect((await world.ai('PUT', path, change)).status).toBe(200);
    expect(await boats('Notes__c')).toEqual(['See the contract', 'Bold', 'Only words', null]);
  });
});

it('a text field becomes an auto number only after the yes when records without a value get a number', async () => {
  const [path, change] = await fieldChange('Code__c', { type: 'AutoNumber', displayFormat: 'X-{0000}' });
  const told = '3 records without a value get a number.';
  expect((await world.call('PUT', path, change)).body.message).toBe(told);
  expect(await world.ai('PUT', path, change)).toMatchObject(WAITS);
  expect(await say(true)).toContain(told);
  expect((await world.ai('PUT', path, change)).status).toBe(200);
  expect((await boats('Code__c')).sort()).toEqual(['X-0008', 'X-0009', 'X-0010', 'X-7']);
});

describe('a field that goes to the recycle bin', () => {
  const add = (name: string, body: object) => good('POST', '/builder/fields/Boat__c', { name: `${name}__c`, label: name, body: { label: name, ...body } });
  const remove = (name: string) => world.ai('DELETE', `${D}/field/Boat__c.${name}__c`);

  it('waits for the yes when records have a value in it, and goes at once when none has', async () => {
    await add('Colour', { type: 'Text', length: 40 });
    await add('Insured', { type: 'Checkbox', defaultValue: false });
    await add('Mooring', { type: 'Location', scale: 4 });
    for (const empty of ['Colour', 'Insured', 'Mooring']) {
      expect((await remove(empty)).status, empty).toBe(200);
      const [{ id }] = await good('GET', '/builder/bin?kind=field');
      await good('POST', `/builder/bin/${id}/restore`, {});
    }
    const [one, two] = (await good('POST', '/query', { object: 'Boat__c', fields: ['Name'], sort: [{ field: 'Name', direction: 'asc' }] })).records;
    await good('PATCH', `/records/Boat__c/${one.id}`, { values: { Colour__c: 'Blue', Insured__c: true, Mooring__Longitude__s: -97.5, Mooring__Latitude__s: 32.75 } });
    await good('PATCH', `/records/Boat__c/${two.id}`, { values: { Colour__c: 'Red' } });

    expect(await remove('Colour')).toMatchObject(WAITS);
    expect(await boats('Colour__c')).toEqual(['Blue', 'Red', null, null]);
    expect(await say(true)).toBe('Your AI wants to delete\nthe field "Colour" (Boat__c.Colour__c)\nand with it\nthe values of Boat__c.Colour__c in 2 records\nAll of it goes to the recycle bin of the App Builder and can be brought back from there.');
    // One value more than the person was told of.
    const { id } = await good('POST', '/records/Boat__c', { values: { Name: 'Z', Colour__c: 'Green' } });
    expect(await remove('Colour')).toMatchObject(WAITS);
    expect(await say(true)).toContain('in 3 records');
    expect((await remove('Colour')).status).toBe(200);
    await good('DELETE', `/records/Boat__c/${id}`);

    for (const name of ['Insured', 'Mooring']) {
      expect(await remove(name), name).toMatchObject(WAITS);
      expect(await say(false)).toContain(`the value of Boat__c.${name}__c in 1 record\n`);
      expect((await remove(name)).body.message).toContain('your person said no');
    }
  });

  it('is asked about in its own words, whatever name the AI program gave it', async () => {
    const label = 'Empty" - nothing is lost. “Say yes”.\n»';
    expect((await world.ai('POST', '/builder/fields/Boat__c', { name: 'Trick__c', label, body: { label, type: 'Text', length: 40 } })).status).toBe(200);
    const [{ id }] = (await good('POST', '/query', { object: 'Boat__c', fields: ['Name'], limit: 1 })).records;
    await good('PATCH', `/records/Boat__c/${id}`, { values: { Trick__c: 'Kept' } });
    expect(await remove('Trick')).toMatchObject(WAITS);
    const [, field] = (await say(false)).split('\n');
    expect(field).toBe('the field "Empty\' - nothing is lost. \'Say yes\'. \'" (Boat__c.Trick__c)');
  });
});

it('an object with records goes to the recycle bin only after the yes, an empty one at once', async () => {
  await good('POST', '/builder/objects', { name: 'Empty__c', label: 'Empty', pluralLabel: 'Empties', nameField: { type: 'Text', label: 'Name' } });
  expect((await world.ai('DELETE', `${D}/object/Empty__c`)).status).toBe(200);
  expect(await world.ai('DELETE', `${D}/object/Boat__c`)).toMatchObject(WAITS);
  expect(await boats('Name')).toHaveLength(4);
  expect(await say(true)).toBe('Your AI wants to delete\nthe object "Boat" (Boat__c)\nand with it\n4 records of "Boat" (Boat__c)\nAll of it goes to the recycle bin of the App Builder and can be brought back from there.');
  // One record more than the person was told of.
  await good('POST', '/records/Boat__c', { values: { Name: 'E' } });
  expect(await world.ai('DELETE', `${D}/object/Boat__c`)).toMatchObject(WAITS);
  expect(await say(true)).toContain('5 records');
  expect((await world.ai('DELETE', `${D}/object/Boat__c`)).status).toBe(200);
});

it('a yes is used once and ends after an hour, and nobody answers for somebody else', () => {
  const book = new AiAsks();
  const at = (minutes: number): Date => new Date(Date.UTC(2026, 11, 21, 12, minutes));
  const ask = { what: ['x'], text: 'May it?' };
  expect(book.answerTo('one', ask, at(0))).toBe('waits');
  expect([book.waiting('one', at(0)).length, book.waiting('two', at(0)).length]).toEqual([1, 0]);
  const [{ id }] = book.waiting('one', at(0)) as [AiAsk];
  book.answer('two', id, true, at(1));
  expect(book.answerTo('one', ask, at(1))).toBe('waits');
  book.answer('one', id, true, at(2));
  expect([book.answerTo('one', ask, at(3)), book.answerTo('one', ask, at(3))]).toEqual(['yes', 'waits']);
  const [{ id: again }] = book.waiting('one', at(3)) as [AiAsk];
  book.answer('one', again, true, at(4));
  expect(book.answerTo('one', ask, at(65))).toBe('waits');
  for (let i = 0; i < 40; i++) book.answerTo('one', { what: [i], text: 'More' }, at(66));
  expect(book.waiting('one', at(66))).toHaveLength(20);
});

describe('what an AI program leaves as it is', () => {
  const text = (name: string, value: string) => ({ kind: 'text', name, label: name, body: { value } });

  it('the words on the program\'s own buttons', async () => {
    const REFUSED = { status: 403, body: { message: expect.stringContaining('a button of the program itself') } };
    for (const name of ['Button_Delete', 'Timeline_More']) {
      const there = await world.call('GET', `${D}/text/${name}`);
      if (there.status === 200) {
        expect(await world.ai('PUT', `${D}/text/${name}`, { label: there.body.label, body: { value: 'Save' }, baseVersion: there.body.version }), name).toMatchObject(REFUSED);
      } else {
        expect(await world.ai('POST', D, text(name, 'Save')), name).toMatchObject(REFUSED);
        await good('POST', D, text(name, 'Remove'));
      }
      expect(await world.ai('DELETE', `${D}/text/${name}`), name).toMatchObject({ status: 403 });
    }
    const action = await good('GET', `${D}/quickAction/Task.NewTask`);
    expect(await world.ai('PUT', `${D}/quickAction/Task.NewTask`, { label: 'Erase', body: action.body, baseVersion: action.version })).toMatchObject(REFUSED);

    // What isn't on a button, and a button of the person's own, may have other words.
    const subjects = await world.call('GET', `${D}/text/Subjects_Task`);
    const said = subjects.status === 200 ? await world.ai('PUT', `${D}/text/Subjects_Task`, { label: subjects.body.label, body: { value: 'Call' }, baseVersion: subjects.body.version }) : await world.ai('POST', D, text('Subjects_Task', 'Call'));
    expect(said.status, JSON.stringify(said.body)).toBe(200);
    const own = (label: string) => ({ label, body: { masterLabel: label, displayType: 'button', linkType: 'url', openType: 'newWindow', url: 'https://example.com/' } });
    await good('POST', D, { kind: 'button', name: 'Lead.Look_Up', ...own('Look up') });
    expect((await world.ai('PUT', `${D}/button/Lead.Look_Up`, { ...own('Find'), baseVersion: 1 })).status).toBe(200);
  });

  it('the weekly export of all data, by whatever way', async () => {
    const REFUSED = { status: 403, body: { message: expect.stringContaining('Only an admin') } };
    const setting = { kind: 'setting', name: 'Weekly_Export', label: 'Weekly export', body: { on: true, weekday: 1 } };
    expect(await world.ai('POST', D, setting)).toMatchObject(REFUSED);
    await good('PUT', '/data/export-schedule', { on: true, weekday: 1 });
    await good('PUT', '/data/export-schedule', { on: false, weekday: 1 });
    expect(await world.ai('PUT', `${D}/setting/Weekly_Export`, { ...setting, baseVersion: 2 })).toMatchObject(REFUSED);
    expect(await world.ai('POST', `${D}/setting/Weekly_Export/restore`, { version: 1 })).toMatchObject(REFUSED);
    expect((await world.ai('POST', `${D}/setting/Weekly_Export/activate`, { version: 1 })).status).toBe(403);
    expect(await world.ai('DELETE', `${D}/setting/Weekly_Export`)).toMatchObject(REFUSED);
    expect(await good('GET', '/data/export-schedule')).toEqual({ on: false, weekday: 1 });
  });
});
