import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DescribeView, FlowScreenView, RecordView } from '../../../../packages/platform/src/api.js';
import { writeKey } from '../../lib/write-guard';
import { createCrm, CrmError, type CrmRequest } from '../api/client';
import { httpTransport } from '../api/http';
import { fillMerge, mergeFields } from '../composers/merge';
import { addressOfMail } from '../nav/context';
import { linksUnder, type Links } from '../nav/links';
import { saveUnlessChanged } from '../record/unless-changed';
import { placeOf } from '../shell/routes';

afterEach(() => { vi.unstubAllGlobals(); });

const answer = (status: number, body: object = {}) => {
  const calls: { readonly url: string; readonly init: RequestInit }[] = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => { calls.push({ url, init }); return Promise.resolve(new Response(JSON.stringify(body), { status })); });
  return calls;
};

describe('a request that fails', () => {
  const send = httpTransport();
  it('gives the words of the server', async () => {
    answer(422, { message: 'Not saved.', errors: [{ field: 'City', message: 'Too long.' }] });
    await expect(send({ method: 'POST', path: '/records/Lead', body: {} })).rejects.toMatchObject({ status: 422, message: 'Not saved.', errors: [{ field: 'City' }] });
  });
  it('says what to do when the program is not running', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    await expect(send({ method: 'GET', path: '/session' })).rejects.toMatchObject({ status: 0, message: expect.stringMatching(/Check that it is still running.*server of your own, start the connect file/) as string });
  });
  it('gives the number of an answer that is a page', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('<html>Bad gateway</html>', { status: 502 })));
    await expect(send({ method: 'POST', path: '/records', body: {} })).rejects.toMatchObject({ status: 502, message: 'The server refused this (502). Try again.' });
  });
});

describe('a request without a body', () => {
  it('still says JSON, except when it only reads or carries a file', async () => {
    const calls = answer(200);
    const send = httpTransport();
    await send({ method: 'DELETE', path: '/records/Lead/00Q' });
    await send({ method: 'GET', path: '/session' });
    await send({ method: 'POST', path: '/files', form: new FormData() });
    expect(calls.map(({ init }) => (init.headers as Record<string, string>)['content-type'])).toEqual(['application/json', undefined, undefined]);
  });
});

describe('a server that is too busy (429)', () => {
  const busyThen = (...statuses: readonly number[]) => {
    const methods: string[] = [];
    vi.stubGlobal('fetch', (_: string, init: RequestInit) => {
      const status = statuses[Math.min(methods.length, statuses.length - 1)]!;
      methods.push(init.method ?? 'GET');
      return Promise.resolve(new Response(JSON.stringify(status === 200 ? { ok: true } : { message: 'Too many requests.' }), { status }));
    });
    return methods;
  };
  const send = httpTransport();
  it('is asked once more for what only reads', async () => {
    const methods = busyThen(429, 200);
    await expect(send({ method: 'GET', path: '/session' })).resolves.toMatchObject({ data: { ok: true } });
    expect(methods).toHaveLength(2);
    const questions = busyThen(429, 200);
    await expect(send({ method: 'POST', path: '/query', body: {}, repeatable: true })).resolves.toMatchObject({ data: { ok: true } });
    expect(questions).toHaveLength(2);
  });
  it('is asked once more only, and never for a save', async () => {
    const methods = busyThen(429);
    await expect(send({ method: 'GET', path: '/session' })).rejects.toMatchObject({ status: 429, message: 'Too many requests.' });
    expect(methods).toHaveLength(2);
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE'] as const) {
      const saves = busyThen(429, 200);
      await expect(send({ method, path: '/records/Lead/00QX', body: {} })).rejects.toMatchObject({ status: 429 });
      expect(saves).toHaveLength(1);
    }
  });
});

describe('questions and saves', () => {
  it('marks a question, so the write guard lets the same one through again', async () => {
    const calls = answer(200, {});
    const send = httpTransport();
    const crm = createCrm(send);
    await crm.query({ object: 'Lead', fields: ['Id'] });
    await crm.update('Lead', '00QX', { values: { Status: 'Contacted' } });
    expect(calls.map((c) => writeKey(c.url, c.init) === null)).toEqual([true, false]);
  });
  it('marks every call that only reads, and no other', async () => {
    const sent: CrmRequest[] = [];
    const crm = createCrm((request) => { sent.push(request); return Promise.resolve({ data: {}, generation: null }); });
    await crm.query({ object: 'Lead', fields: ['Id'] });
    await crm.cloneDefaults('Lead', '1');
    await crm.duplicates('Lead', {});
    await crm.listQuery('Lead', 'All', {} as Parameters<typeof crm.listQuery>[2]);
    await crm.report('Any');
    expect(sent.every((s) => s.method === 'POST' && s.repeatable === true)).toBe(true);
    sent.length = 0;
    await crm.create('Lead', { values: {} });
    await crm.flowStart('Any', { recordId: null });
    expect(sent.some((s) => s.repeatable)).toBe(false);
  });
  it('keeps a changed call in every client made from it for a form, with the mark of that form', async () => {
    const sent: CrmRequest[] = [];
    const crm = createCrm((request) => { sent.push(request); return Promise.resolve({ data: {}, generation: null }); });
    const debugging = crm.changed((calls) => ({ flowStart: async () => (await calls.send({ method: 'POST', path: '/builder/flows/debug', body: {} })).data as FlowScreenView }));
    const none = { recordId: null };
    await debugging.flowStart('Any', none);
    await debugging.forForm('a').flowStart('Any', none);
    await debugging.forForm('a').forForm('b').flowStart('Any', none);
    await debugging.forForm('a').flowStep('R1', 'next', {});
    await crm.forForm('a').flowStart('Any', none);
    expect(sent.map((s) => [s.path, s.formId])).toEqual([
      ['/builder/flows/debug', undefined], ['/builder/flows/debug', 'a'], ['/builder/flows/debug', 'a'], ['/flows/runs/R1/next', 'a'], ['/flows/Any/start', 'a'],
    ]);
  });
  it('sends the wanted state of a pin', async () => {
    const sent: CrmRequest[] = [];
    await createCrm((request) => { sent.push(request); return Promise.resolve({ data: {}, generation: null }); }).listPin('Lead', 'All', true);
    expect(sent[0]).toMatchObject({ path: '/lists/Lead/All/pin', body: { pinned: true } });
  });
});

describe('a mail link', () => {
  it('gives its address, and nothing when it is written wrongly', () => {
    expect(addressOfMail('mailto:pat%2Btest@example.com?subject=Hi')).toBe('pat+test@example.com');
    expect([addressOfMail('mailto:50%@example.com'), addressOfMail('mailto:')]).toEqual([null, null]);
  });
});

describe('a save of a record that somebody else saved meanwhile', () => {
  const before = { Phone: '1', Status: 'New', LastModifiedDate: 'T1' };
  /** A server on which the record stands as `now`, and is saved again by a job before each of the first `jobs` tries. */
  const run = async (wanted: RecordView['values'], now: RecordView['values'], jobs = 1): Promise<readonly (string | undefined)[]> => {
    const tried: (string | undefined)[] = [];
    await saveUnlessChanged(before, wanted, (at) => {
      tried.push(at);
      return tried.length <= jobs ? Promise.reject(new CrmError(409, 'Someone else changed this record.', [], 'T2')) : Promise.resolve();
    }, () => Promise.resolve({ values: { ...before, ...now, LastModifiedDate: `T${tried.length + 1}` } }));
    return tried;
  };
  it('goes on when its own fields are as they were, or hold what is wanted already', async () => {
    expect(await run({ Status: 'Bad' }, { Phone: '2' })).toEqual(['T1', 'T2']);
    expect(await run({ Status: 'Bad' }, { Status: 'Bad' })).toEqual(['T1', 'T2']);
    expect(await run({}, { Status: 'Working' }, 2)).toEqual(['T1', 'T2', 'T3']);
  });
  it('is refused over another value, and does not try for ever', async () => {
    await expect(run({ Status: 'Bad' }, { Status: 'Working' })).rejects.toThrow('Someone else');
    await expect(run({ Status: 'Bad' }, {}, 3)).rejects.toThrow('Someone else');
  });
});

describe('the addresses of the pages', () => {
  it('are all known when a link writes them', () => {
    const l = linksUnder('/sales');
    const known = (address: string): boolean => { const [path = '', query = ''] = address.slice(l.base.length + 1).split('?'); return placeOf(path, new URLSearchParams(query)).kind !== 'unknown'; };
    expect([l.home(), l.recycleBin(), l.tab('Plans'), l.record('Lead', '00QX'), l.related('Lead', '00QX', 'Tasks'), l.list('Lead', 'All'), l.calendar(), l.newRecord('Lead'), l.search('a')].filter((a) => !known(a))).toEqual([]);
    expect(known('/sales/nothing/like/this')).toBe(false);
  });
});

describe('merge fields', () => {
  const user = { name: 'Olive Owner', firstName: 'Olive', email: 'olive@example.com' };
  const record = { display: { FirstName: 'Ann', Company: 'Quill & <Sons>' } } as unknown as RecordView;
  it('puts the record and the sender in, safe for HTML', () => {
    expect(fillMerge('Hello {{{Recipient.FirstName}}} of {{{Recipient.Company}}}{{{Recipient.Nothing}}}, {{{Sender.FirstName}}}', record, user, true)).toBe('Hello Ann of Quill &amp; &lt;Sons&gt;, Olive');
    expect(fillMerge('For {{{Recipient.Company}}}', record, user, false)).toBe('For Quill & <Sons>');
  });
  it('offers no lookups, ids or formulas that hold markup', () => {
    const fields = [['Id', 'id'], ['FirstName', 'string'], ['OwnerId', 'reference'], ['Call__c', 'formula']].map(([name, type]) => ({ name, type, label: name }));
    expect(mergeFields({ fields } as unknown as DescribeView).map((f) => f.token)).toEqual(['{{{Recipient.FirstName}}}', '{{{Sender.Name}}}', '{{{Sender.FirstName}}}', '{{{Sender.Email}}}']);
  });
});
