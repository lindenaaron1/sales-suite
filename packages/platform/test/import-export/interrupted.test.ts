import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SaveHook } from '../../src/contracts.js';
import { claimImport, moveImport, renewImport } from '../../src/import-export/imports/store.js';
import { readBackup, type FileStore, type FinishedEvent } from '../../src/import-export/index.js';
import { holdLease } from '../../src/import-export/lease.js';
import { NOW } from '../support/platform.js';
import { byRef, csv, ref, imported, kit, leads, plan, previewed, resultLines, testLeads, undone, type Kit } from './support.js';

/** Stands for an automation: a fee is worked out from the deal size, and a field nobody may edit is filled. */
const automation: SaveHook = {
  name: 'made up',
  beforeSave: async (_ctx, change) => { if (change.object === 'Lead') change.record.values['Fee__c'] = Number(change.record.values['Deal_Size__c'] ?? 0) / 100; },
};

let k: Kit;
beforeAll(async () => { k = await kit({ batchSize: 5 }, { hooks: [automation] }); });
afterAll(async () => { await k.db.close(); });
beforeEach(async () => {
  await k.db.query('DELETE FROM crm_imports');
  await k.db.query('DELETE FROM o_lead');
  await k.db.query('DELETE FROM o_zone__c');
  k.log.length = 0;
  k.clock.now = NOW;
});

/** Files that stop coming after some bytes until `go` is called: a server caught in the middle. */
function stalling(files: FileStore, after: number): { files: FileStore; go: () => void } {
  let go!: () => void;
  const gate = new Promise<void>((resolve) => { go = resolve; });
  return {
    go,
    files: {
      ...files,
      async *read(key) {
        let sent = 0;
        for await (const piece of files.read(key)) {
          for (let at = 0; at < piece.length; at += 200) {
            if (sent > after) await gate;
            yield piece.subarray(at, at + 200);
            sent += 200;
          }
        }
      },
    },
  };
}

async function until(check: () => Promise<boolean>): Promise<void> {
  for (let i = 0; !(await check()); i++) {
    if (i > 500) throw new Error('It did not happen.');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const leadCount = (): Promise<number> => k.records.count(k.ctx(), { object: 'Lead', fields: [] });

describe('an import that is interrupted', () => {
  it('belongs to the one who holds it, until its time is over', async () => {
    const { id } = await previewed(k, testLeads());
    await moveImport(k.db, id, ['previewed'], { status: 'running' });
    expect(await claimImport(k.db, id, 'first', 60)).toMatchObject({ id });
    expect(await claimImport(k.db, id, 'second', 60)).toBeNull();
    await k.db.query("UPDATE crm_imports SET lease_until = clock_timestamp() - interval '1 second' WHERE id = $1", [id]);
    expect(await claimImport(k.db, id, 'second', 60)).toMatchObject({ id });
    await expect(renewImport(k.db, id, 'first', 60)).rejects.toThrow();
  });

  it('is taken over by another server without saving a row or telling a person twice', async () => {
    for (let i = 0; i < 5; i++) await k.records.create(k.ctx(), 'Zone__c', { Name: `Zone ${i}` });
    const rows = Array.from({ length: 25 }, (_, i) => `Example ${i},Tester,${ref(i)},Zone ${Math.floor(i / 5)}`);
    const { id } = await previewed(k, csv('Company,Last Name,Ref,Zone', ...rows));
    const events: FinishedEvent[] = [];
    const onFinished = (event: FinishedEvent): void => { events.push(event); };

    // The first server has read its second batch and waits at the gate just before it saves it.
    let open!: () => void;
    let arrive!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    const arrived = new Promise<void>((resolve) => { arrive = resolve; });
    const query: typeof k.records.query = async (ctx, spec) => {
      const found = await k.records.query(ctx, spec);
      if (spec.object === 'Zone__c' && JSON.stringify(spec.filters).includes('zone 1')) {
        arrive();
        await gate;
      }
      return found;
    };
    let isOver = false;
    let late = 0;
    const saveMany: typeof k.records.saveMany = (...all) => {
      if (isOver) late += 1;
      return k.records.saveMany(...all);
    };
    const first = k.server({ platform: { ...k, records: { ...k.records, query, saveMany } }, leaseSeconds: 0, onFinished });
    await first.imports.run(k.ctx(), id);
    await arrived;
    expect(await leadCount()).toBe(5);

    const second = k.server({ onFinished });
    expect(await second.resume(k.ctx('job'))).toBe(1);
    await second.idle();
    isOver = true;
    open();
    await first.idle();
    // Its rows would only fail as repeated Refs; it must not even try.
    expect(late).toBe(0);
    expect(await k.data.imports.get(k.ctx(), id)).toMatchObject({ status: 'done', counts: { create: 25, failed: 0, skipped: 0 } });
    expect(await leadCount()).toBe(25);
    expect(k.log).toEqual([]);
    expect(events).toEqual([{ what: 'import', id, userId: k.ctx().user.id, ok: true }]);
    expect(await second.resume(k.ctx('job'))).toBe(0);
  });

  it('stops when a person asks, says which rows were not reached, and can be undone', async () => {
    const { id } = await previewed(k, testLeads());
    const slow = stalling(k.files, 1200);
    const server = k.server({ files: slow.files });
    await server.imports.run(k.ctx(), id);
    await until(async () => (await k.data.imports.get(k.ctx(), id)).counts!.create >= 5);
    await server.imports.cancel(k.ctx(), id);
    slow.go();
    await server.idle();
    const view = await k.data.imports.get(k.ctx(), id);
    expect(view).toMatchObject({ status: 'done', cancelled: true });
    const { create, skipped } = view.counts!;
    expect([create + skipped, create < 25, await leadCount()]).toEqual([25, true, create]);
    expect((await resultLines(k, id)).filter((l) => l.includes(',Skipped,'))).toHaveLength(skipped);
    expect((await undone(k, id)).undo).toEqual({ restored: 0, removed: create, leftAlone: 0 });
    expect(await leadCount()).toBe(0);
  });

  it('goes on where it stopped after a problem on the server, and logs no values', async () => {
    let broken = true;
    const cleanRow = (_: string, texts: Readonly<Record<string, string>>) => {
      if (broken && texts['Ref__c'] === ref(12)) throw Object.assign(new Error(`no connection while reading ${texts['Company']}`), { code: 'EIO' });
      return texts;
    };
    const { id } = await previewed(k, testLeads());
    const server = k.server({ cleanRow });
    await server.imports.run(k.ctx(), id);
    await server.idle();
    const stopped = await server.imports.get(k.ctx(), id);
    expect(stopped).toMatchObject({ status: 'failed', counts: { create: 10 }, canUndo: true });
    expect(stopped.message).toContain('goes on where it stopped');
    expect(k.log).toEqual([`Import ${id} stopped while backing-up: Error EIO`]);
    broken = false;
    await server.imports.run(k.ctx(), id);
    await server.idle();
    expect(await server.imports.get(k.ctx(), id)).toMatchObject({ status: 'done', counts: { create: 25 }, message: null });
    expect(await leadCount()).toBe(25);
  });
});

describe('safety', () => {
  it('changes nothing when the backup cannot be read back', async () => {
    await imported(k, testLeads(3));
    const damaged: FileStore = {
      ...k.files,
      write: (key, content) => (key.endsWith('backup.ndjson.gz') ? k.files.write(key, Buffer.from('lost')) .then(async (stored) => { for await (const _ of content as AsyncIterable<Uint8Array>); return stored; }) : k.files.write(key, content)),
    };
    const server = k.server({ files: damaged });
    const { id } = await previewed(k, csv('Ref,City', `${ref(0)},Elton`), byRef, server);
    await server.imports.run(k.ctx(), id);
    await server.idle();
    const view = await server.imports.get(k.ctx(), id);
    expect(view).toMatchObject({ status: 'failed', canUndo: false });
    expect(view.message).toContain('nothing was changed');
    expect((await leads(k, ['City'])).get(ref(0))!['City']).toBe('Northfield');
    await k.data.imports.run(k.ctx(), id);
    await k.data.imports.finished(id);
    expect((await leads(k, ['City'])).get(ref(0))!['City']).toBe('Elton');
  });

  it('shows no results of an import whose backup could not be written, and lets it be previewed again', async () => {
    await imported(k, testLeads(3));
    const server = k.server({ files: { ...k.files, write: async () => { throw new Error('no connection'); } } });
    const { id } = await previewed(k, csv('Ref,City', `${ref(0)},Elton`, `${ref(90)},Elton`), byRef);
    await server.imports.run(k.ctx(), id);
    await server.idle();
    expect(await k.data.imports.get(k.ctx(), id)).toMatchObject({
      status: 'failed', counts: null, problems: [], canUndo: false, message: 'The import stopped because of a problem on the server. Nothing was changed. Start it again.',
    });
    await expect(k.data.imports.results(k.ctx(), id)).rejects.toThrow('no results yet');
    k.clock.now = new Date(k.clock.now.getTime() + 25 * 3_600_000);
    await expect(k.data.imports.run(k.ctx(), id)).rejects.toThrow('more than a day old');
    await k.data.imports.preview(k.ctx(), id);
    await k.data.imports.finished(id);
    expect(await k.data.imports.get(k.ctx(), id)).toMatchObject({ status: 'previewed', counts: { update: 1, failed: 1 } });
  });

  it('keeps the backup of the server that took over when the slow one writes its own later', async () => {
    await imported(k, testLeads(3));
    const { id } = await previewed(k, csv('Ref,Website', `${ref(0)},https://example.com`), byRef);
    const events: FinishedEvent[] = [];
    const onFinished = (event: FinishedEvent): void => { events.push(event); };
    let open!: () => void;
    let arrive!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    const arrived = new Promise<void>((resolve) => { arrive = resolve; });
    const files: FileStore = {
      ...k.files,
      async write(key, content) {
        const pieces: Uint8Array[] = [];
        for await (const piece of content as AsyncIterable<Uint8Array>) pieces.push(piece);
        arrive();
        await gate;
        return k.files.write(key, Buffer.concat(pieces));
      },
    };
    const slow = k.server({ files, leaseSeconds: 0, onFinished });
    await slow.imports.run(k.ctx(), id);
    await arrived;
    await k.records.update(k.ctx(), 'Lead', String((await leads(k, [])).get(ref(0))!['Id']), { City: 'Luton' });
    const second = k.server({ onFinished });
    expect(await second.resume(k.ctx('job'))).toBe(1);
    await second.idle();
    open();
    await slow.idle();

    const { rows: [stored] } = await k.db.query<{ backup: { key: string } }>('SELECT backup FROM crm_imports WHERE id = $1', [id]);
    const cities = [];
    for await (const { values } of readBackup(k.files, stored!.backup.key)) cities.push(values['City']);
    expect(cities).toEqual(['Luton']);
    expect(await k.data.imports.get(k.ctx(), id)).toMatchObject({ status: 'done', counts: { update: 1 } });
    expect(events).toEqual([{ what: 'import', id, userId: k.ctx().user.id, ok: true }]);
    expect(k.log).toEqual([]);
  });

  it('puts back what automations changed on the record, and undoes only the newest import', async () => {
    const first = await imported(k, testLeads(3));
    const second = await imported(k, csv('Ref,Deal Size', `${ref(0)},2000`), byRef);
    expect((await leads(k, ['Fee__c'])).get(ref(0))!['Fee__c']).toBe(20);
    expect((await k.data.imports.get(k.ctx(), first.id)).canUndo).toBe(false);
    await expect(k.data.imports.undo(k.ctx(), first.id)).rejects.toThrow('Only the most recent import');
    await undone(k, second.id);
    expect((await leads(k, ['Fee__c', 'Deal_Size__c'])).get(ref(0))).toMatchObject({ Fee__c: 12_500, Deal_Size__c: 1_250_000 });
    await expect(k.data.imports.undo(k.ctx(), second.id)).rejects.toThrow('already undone');
    expect((await k.data.imports.list(k.ctx())).map((v) => v.id).sort()).toEqual([first.id, second.id].sort());
  });

  it('makes a new backup after a stop during the first one, and the import before stays undoable until then', async () => {
    const first = await imported(k, testLeads(3));
    const { id } = await previewed(k, csv('Ref,City', `${ref(0)},Elton`), byRef);
    let gate!: () => void;
    const waiting = new Promise<void>((resolve) => { gate = resolve; });
    const server = k.server({ files: { ...k.files, write: async (key, content) => { await waiting; return k.files.write(key, content); } } });
    await server.imports.run(k.ctx(), id);
    await server.imports.cancel(k.ctx(), id);
    gate();
    await server.idle();
    expect(await k.data.imports.get(k.ctx(), id)).toMatchObject({ status: 'previewed', canUndo: false });
    expect((await k.data.imports.get(k.ctx(), first.id)).canUndo).toBe(true);
    const { rows } = await k.db.query<{ backed_up: boolean; backup: unknown }>('SELECT backed_up, backup FROM crm_imports WHERE id = $1', [id]);
    expect(rows).toEqual([{ backed_up: false, backup: null }]);
    await k.data.imports.run(k.ctx(), id);
    await k.data.imports.finished(id);
    expect(await k.data.imports.get(k.ctx(), id)).toMatchObject({ status: 'done', canUndo: true, counts: { update: 1 } });
    expect((await k.data.imports.get(k.ctx(), first.id)).canUndo).toBe(false);
  });

  it('leaves the preview whole when it is stopped just after the backup was written', async () => {
    await imported(k, testLeads(3));
    const before = await previewed(k, csv('Ref,City', `${ref(0)},Elton`, `${ref(90)},Elton`), byRef);
    const files: FileStore = {
      ...k.files,
      async write(key, content) {
        const stored = await k.files.write(key, content);
        await k.data.imports.cancel(k.ctx(), before.id);
        return stored;
      },
    };
    const server = k.server({ files });
    await server.imports.run(k.ctx(), before.id);
    await server.idle();
    const { status, counts, problems, preview } = await k.data.imports.get(k.ctx(), before.id);
    expect({ status, counts, problems, preview }).toEqual({ status: 'previewed', counts: before.counts, problems: before.problems, preview: before.preview });
    expect(counts).toMatchObject({ update: 1, failed: 1 });
    expect((await leads(k, ['City'])).get(ref(0))!['City']).toBe('Northfield');
  });

  it('does not go on for a person who may no longer import; the owner can', async () => {
    const { id } = await previewed(k, testLeads(3));
    await k.db.query("UPDATE crm_imports SET status = 'backing-up', lease = 'gone', lease_until = now() - interval '1 minute' WHERE id = $1", [id]);
    const events: FinishedEvent[] = [];
    const server = k.server({ stillMay: (_user, work) => work !== 'import', onFinished: (event) => { events.push(event); } });
    expect(await server.resume(k.ctx('job'))).toBe(1);
    await server.idle();
    const view = await k.data.imports.get(k.ctx(), id);
    expect(view.status).toBe('failed');
    expect(view.message).toContain('may no longer import');
    expect(events).toEqual([{ what: 'import', id, userId: k.ctx().user.id, ok: false }]);
    expect(await leadCount()).toBe(0);
    await k.data.imports.run(k.ctx(), id);
    await k.data.imports.finished(id);
    expect(await leadCount()).toBe(3);
  });

  it('is not previewed again by itself: a file that brought the server down would do so at every start', async () => {
    const { id } = await previewed(k, testLeads(3));
    await k.db.query("UPDATE crm_imports SET status = 'previewing', message = NULL, lease = 'gone', lease_until = now() - interval '1 minute' WHERE id = $1", [id]);
    let isRead = false;
    const server = k.server({ files: { ...k.files, read: (key) => { isRead = true; return k.files.read(key); } } });
    await server.resume(k.ctx('job'));
    await server.idle();
    expect(isRead).toBe(false);
    expect(await server.imports.get(k.ctx(), id)).toMatchObject({ status: 'planned', message: 'This stopped because the program was closed or stopped answering before the preview was ready. Nothing was changed.' });
    expect(await server.resume(k.ctx('job'))).toBe(0);
    // The person can.
    await server.imports.preview(k.ctx(), id);
    await server.idle();
    expect(await server.imports.get(k.ctx(), id)).toMatchObject({ status: 'previewed', message: null, counts: { create: 3 } });
  });

  it('keeps its hold on an import while a part takes long', async () => {
    const { id } = await previewed(k, testLeads(1));
    await k.db.query("UPDATE crm_imports SET status = 'running', lease = 'mine', lease_until = now() - interval '1 hour' WHERE id = $1", [id]);
    const release = holdLease({ seconds: 3, stuckSeconds: 60, renew: () => renewImport(k.db, id, 'mine', 3), onStuck: () => undefined });
    await until(async () => (await k.db.query<{ held: boolean }>('SELECT lease_until > now() AS held FROM crm_imports WHERE id = $1', [id])).rows[0]!.held);
    release();
    expect(await k.data.resume(k.ctx('job'))).toBe(0);
  });

  it('gives an import up when its file never comes, so that the same server can go on with it', async () => {
    const { id } = await previewed(k, testLeads(12));
    let hangs = true;
    const files: FileStore = { ...k.files, read: (key) => (hangs ? (async function* () { yield await new Promise<Uint8Array>(() => undefined); })() : k.files.read(key)) };
    const server = k.server({ files, leaseSeconds: 1, stuckSeconds: 0.5 });
    await server.imports.run(k.ctx(), id);
    await until(async () => k.log.length > 0);
    expect(k.log).toEqual([`Import ${id} has not moved while backing-up, so it is given up to the next try.`]);
    hangs = false;
    await until(async () => (await server.resume(k.ctx('job'))) === 1);
    await server.idle();
    expect(await k.data.imports.get(k.ctx(), id)).toMatchObject({ status: 'done', counts: { create: 12 } });
  });

  it('ends an import whose person has no User record any more; the owner can go on with it', async () => {
    const { id } = await previewed(k, testLeads(3));
    await k.db.query("UPDATE crm_imports SET status = 'backing-up', lease = 'gone', lease_until = now() - interval '1 minute' WHERE id = $1", [id]);
    const events: FinishedEvent[] = [];
    const server = k.server({ userFor: async () => null, onFinished: (event) => { events.push(event); } });
    expect(await server.resume(k.ctx('job'))).toBe(1);
    await server.idle();
    expect(await k.data.imports.get(k.ctx(), id)).toMatchObject({
      status: 'failed', counts: null, message: 'This stopped because the person who started it has no User record any more. Nothing was changed. The owner can start it again.',
    });
    expect([events, await leadCount(), await server.resume(k.ctx('job'))]).toEqual([[], 0, 0]);
    await k.data.imports.run(k.ctx(), id);
    await k.data.imports.finished(id);
    expect(await leadCount()).toBe(3);
  });

  it('starts nothing from the beginning again when it changed records while somebody was still asking', async () => {
    const { id } = await previewed(k, testLeads(3));
    await k.db.query("UPDATE crm_imports SET status = 'failed' WHERE id = $1", [id]);
    // Between the look at the import and the click, another one's start went through and stopped half way.
    const describe: typeof k.records.describe = async (name) => {
      await k.db.query('UPDATE crm_imports SET backed_up = true WHERE id = $1', [id]);
      return k.records.describe(name);
    };
    const server = k.server({ platform: { ...k, records: { ...k.records, describe } } });
    await expect(server.imports.run(k.ctx(), id)).rejects.toThrow('already running');
    expect((await k.db.query('SELECT status, backed_up FROM crm_imports WHERE id = $1', [id])).rows).toEqual([{ status: 'failed', backed_up: true }]);
    expect(await moveImport(k.db, id, ['failed'], { status: 'previewing' }, true)).toBeNull();
  });

  it('starts only from a preview of the last day', async () => {
    const { id } = await previewed(k, testLeads(1));
    k.clock.now = new Date(k.clock.now.getTime() + 25 * 3_600_000);
    await expect(k.data.imports.run(k.ctx(), id)).rejects.toThrow('more than a day old');
    await k.data.imports.preview(k.ctx(), id);
    await k.data.imports.finished(id);
    await k.data.imports.run(k.ctx(), id);
    await k.data.imports.finished(id);
    expect(await leadCount()).toBe(1);
  });

  it('keeps the undo of an import when a later one changed nothing', async () => {
    const first = await imported(k, testLeads(3));
    const second = await imported(k, csv('Ref,City', `${ref(0)},Northfield`), byRef);
    expect(second).toMatchObject({ status: 'done', canUndo: false, counts: { update: 0, unchanged: 1 } });
    expect((await undone(k, first.id)).undo).toEqual({ restored: 0, removed: 3, leftAlone: 0 });
  });

  it('starts once when two people click, and not again afterwards', async () => {
    const { id } = await previewed(k, testLeads(8));
    const both = await Promise.allSettled([k.data.imports.run(k.ctx(), id), k.data.imports.run(k.ctx(), id)]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    await k.data.idle();
    expect(await leadCount()).toBe(8);
    await expect(k.data.imports.plan(k.ctx(), id, plan({ Company: 'Company' }))).rejects.toThrow('already started');
  });

  it('forgets the file at once when its object was erased', async () => {
    const { id } = await imported(k, testLeads(1));
    expect(await k.data.purge(k.ctx('job'))).toBe(0);
    await k.db.query("UPDATE crm_imports SET object = 'Gone__c' WHERE id = $1", [id]);
    expect(await k.data.purge(k.ctx('job'))).toBe(1);
  });

  it('forgets the file and the results after 30 days, but not the backup', async () => {
    await imported(k, testLeads(2));
    const { id } = await imported(k, csv('Ref,City', `${ref(0)},Elton`), byRef);
    k.clock.now = new Date(k.clock.now.getTime() + 31 * 86_400_000);
    expect(await k.data.purge(k.ctx('job'))).toBe(2);
    await expect(k.data.imports.results(k.ctx(), id)).rejects.toThrow('no longer kept');
    const view = await k.data.imports.get(k.ctx(), id);
    expect(view).toMatchObject({ canUndo: false, counts: { update: 1 } });
    expect(view.columns.flatMap((c) => c.samples)).toEqual([]);
    const pieces = [];
    const { rows: [stored] } = await k.db.query<{ backup: { key: string } }>('SELECT backup FROM crm_imports WHERE id = $1', [id]);
    for await (const piece of k.files.read(stored!.backup.key)) pieces.push(piece);
    expect(pieces.length).toBeGreaterThan(0);
  });
});
