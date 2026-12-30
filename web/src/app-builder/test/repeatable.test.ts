import { describe, expect, it } from 'vitest';
import type { CrmRequest } from '../../sales/api/client';
import { askingAgain, onlyAsks } from '../api/repeatable';

const post = (path: string, body: unknown = {}): CrmRequest => ({ method: 'POST', path, body });

describe('the guard against double clicks', () => {
  it('leaves questions alone', () => {
    for (const path of [
      '/query', '/reports/run', '/dashboards/Sales_Overview/refresh', '/builder/pages/analyze', '/builder/flows/validate', '/builder/formula/check', '/builder/reports/validate',
      '/builder/dashboards/preview', '/builder/fields/Lead/Status/preview-change', '/builder/fields/Lead/Status/delete-check', '/builder/apps/Shop/delete-check', '/builder/objects/Room__c/delete-check'
    ]) expect(onlyAsks(post(path)), path).toBe(true);
    expect(onlyAsks(post('/builder/flows/debug', { rollback: true }))).toBe(true);
  });
  it('still stops a save sent twice', () => {
    for (const path of [
      '/builder/designs', '/builder/designs/page/Lead_Record_Page/activate', '/builder/designs/page/x/restore', '/builder/fields/Lead', '/builder/objects',
      '/builder/apps/Shop/delete', '/builder/bin/b1/erase', '/data/imports/i1/preview', '/data/imports/i1/run', '/data/imports/i1/undo', '/data/exports',
    ]) expect(onlyAsks(post(path)), path).toBe(false);
    expect(onlyAsks(post('/builder/flows/debug', { rollback: false }))).toBe(false);
    expect(onlyAsks({ method: 'PUT', path: '/query' })).toBe(false);
  });
  it('marks the request itself', async () => {
    const sent: CrmRequest[] = [];
    const send = askingAgain((r) => { sent.push(r); return Promise.resolve({ data: null, generation: null }); });
    await send(post('/query', { object: 'Lead' }));
    await send(post('/builder/designs'));
    expect(sent).toEqual([{ ...post('/query', { object: 'Lead' }), repeatable: true }, post('/builder/designs')]);
  });
});
