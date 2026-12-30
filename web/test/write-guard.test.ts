import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCrm } from '../src/sales/api/client';
import { httpTransport } from '../src/sales/api/http';
import { REPEATABLE, REPEAT_WINDOW_MS, guardedFetch, writeKey } from '../src/lib/write-guard';

function fakeFetch() {
  const calls: string[] = [];
  const pending: Array<(r: Response) => void> = [];
  const f = ((input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${String(input)} ${String(init?.body ?? '')}`);
    return new Promise<Response>((res) => pending.push(res));
  }) as typeof fetch;
  return { f, calls, answer: (i: number, body = '{"ok":true}', status = 200) => pending[i]!(new Response(body, { status })) };
}

describe('the write guard', () => {
  it('knows a save from a read, and leaves uploads and other addresses alone', () => {
    expect(writeKey('/api/crm/records/Lead', { method: 'POST', body: '{"a":1}' })).toBe('POST /api/crm/records/Lead {"a":1}');
    expect(writeKey('/api/crm/session', undefined)).toBeNull();
    expect(writeKey('/api/crm/session', { method: 'GET' })).toBeNull();
    expect(writeKey('/api/files', { method: 'POST', body: new FormData() })).toBeNull();
    expect(writeKey('/elsewhere/', { method: 'POST', body: '{}' })).toBeNull();
    expect(writeKey('/api/crm/lists/query', { method: 'POST', body: '{}', headers: { [REPEATABLE]: '1' } })).toBeNull();
    expect(writeKey(new Request('https://example.com/api/crm/lists/query', { method: 'POST', headers: { [REPEATABLE]: '1' } }), undefined)).toBeNull();
    expect(writeKey('/api/crm/records', { method: 'POST', body: '{}', headers: { accept: 'application/json' } })).toBe('POST /api/crm/records {}');
    expect(writeKey('https://example.com/api/notes?x=1', { method: 'POST', body: 'b' })).toBe('POST /api/notes?x=1 b');
  });

  it('sends a save pressed twice while on its way once, and gives both the same answer', async () => {
    const { f, calls, answer } = fakeFetch();
    const g = guardedFetch(f, () => 1000);
    const a = g('/api/notes', { method: 'POST', body: '{"note":"x"}' });
    const b = g('/api/notes', { method: 'POST', body: '{"note":"x"}' });
    expect(calls).toHaveLength(1);
    answer(0, '{"id":7}');
    expect(await (await a).json()).toEqual({ id: 7 });
    expect(await (await b).json()).toEqual({ id: 7 });
  });

  it('sends a repeat within a few seconds of the answer once, and a later one again', async () => {
    const { f, calls, answer } = fakeFetch();
    let t = 1000;
    const g = guardedFetch(f, () => t);
    const a = g('/api/notes', { method: 'POST', body: 'x' });
    answer(0);
    await a;
    t += REPEAT_WINDOW_MS - 10;
    await g('/api/notes', { method: 'POST', body: 'x' });
    expect(calls).toHaveLength(1);
    t += REPEAT_WINDOW_MS + 10;
    void g('/api/notes', { method: 'POST', body: 'x' });
    expect(calls).toHaveLength(2);
  });

  it('sends different saves, and reads, every time', () => {
    const { f, calls } = fakeFetch();
    const g = guardedFetch(f, () => 1000);
    void g('/api/notes', { method: 'POST', body: 'x' });
    void g('/api/notes', { method: 'POST', body: 'y' });
    void g('/api/notes');
    void g('/api/notes');
    expect(calls).toHaveLength(4);
  });

  it('lets a save that failed on the way be tried again at once', async () => {
    const calls: number[] = [];
    let n = 0;
    const f = (() => { calls.push(n); n += 1; return n === 1 ? Promise.reject(new Error('offline')) : Promise.resolve(new Response('{}')); }) as typeof fetch;
    const g = guardedFetch(f, () => 1000);
    await expect(g('/api/notes', { method: 'POST', body: 'x' })).rejects.toThrow('offline');
    await g('/api/notes', { method: 'POST', body: 'x' });
    expect(calls).toHaveLength(2);
  });

  it('sends on, off, on within a few seconds three times', async () => {
    const { f, calls, answer } = fakeFetch();
    const g = guardedFetch(f, () => 1000);
    const on = { method: 'PUT', body: '{"enabled":true}' };
    const off = { method: 'PUT', body: '{"enabled":false}' };
    const a = g('/api/crm/settings', on); answer(0); await a;
    const b = g('/api/crm/settings', off); answer(1); await b;
    const c = g('/api/crm/settings', on); answer(2, '{"enabled":true}'); await c;
    expect(calls).toHaveLength(3);
  });

  it('sends a save again at once after a failed answer', async () => {
    const { f, calls, answer } = fakeFetch();
    const g = guardedFetch(f, () => 1000);
    const a = g('/api/notes', { method: 'POST', body: 'x' });
    answer(0, '{"error":"busy"}', 503);
    expect((await a).status).toBe(503);
    void g('/api/notes', { method: 'POST', body: 'x' });
    expect(calls).toHaveLength(2);
  });

  it('sends on, off, on three times even while the first is still on its way', async () => {
    const { f, calls, answer } = fakeFetch();
    const g = guardedFetch(f, () => 1000);
    const on = { method: 'PUT', body: '{"enabled":true}' };
    const a = g('/api/crm/settings', on);
    void g('/api/crm/settings', { method: 'PUT', body: '{"enabled":false}' });
    void g('/api/crm/settings', on);
    expect(calls).toHaveLength(3);
    answer(0); await a;
  });
});

describe('the same words in two forms', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const LEAD = { values: { LastName: 'Tester', Company: 'Example Ltd' } };
  const crmOver = (f: typeof fetch) => {
    vi.stubGlobal('fetch', guardedFetch(f, () => 1000));
    return createCrm(httpTransport());
  };

  it('are two records, also within a second', async () => {
    const { f, calls, answer } = fakeFetch();
    const crm = crmOver(f);
    const first = crm.forForm('a:0').create('Lead', LEAD);
    answer(0, '{"id":"1"}');
    const second = crm.forForm('a:1').create('Lead', LEAD);
    answer(1, '{"id":"2"}');
    expect([(await first).id, (await second).id]).toEqual(['1', '2']);
    expect(calls).toHaveLength(2);
  });

  it('are one record when one form is saved three times', async () => {
    const { f, calls, answer } = fakeFetch();
    const form = crmOver(f).forForm('a:0');
    const saves = [form.create('Lead', LEAD), form.create('Lead', LEAD)];
    answer(0, '{"id":"1"}');
    await Promise.all(saves);
    saves.push(form.create('Lead', LEAD));
    expect((await Promise.all(saves)).map((r) => r.id)).toEqual(['1', '1', '1']);
    expect(calls).toHaveLength(1);
  });

  it('are two steps on two screens of an automation', async () => {
    const { f, calls, answer } = fakeFetch();
    const crm = crmOver(f);
    const step = crm.forForm('run:1:0').flowStep('R1', 'next', {});
    answer(0);
    await step;
    void crm.forForm('run:2:0').flowStep('R1', 'next', {});
    expect(calls).toHaveLength(2);
  });
});
