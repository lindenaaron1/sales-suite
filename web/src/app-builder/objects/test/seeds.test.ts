import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fieldFromDesign } from '../../../../../packages/platform/src/records/model-fields';
import type { JsonObject, LayoutBody, PathBody } from '../../engine';
import { actionBody, actionDraft, type QuickActionBody } from '../actions/model';
import { bodyOf, detailProblems, draftOf, standardBodyOf } from '../fields/draft';
import { layoutBody, layoutDraft } from '../layouts/model';
import { pathBody, pathDraft } from '../path/steps';

// Every design the program comes with, opened and saved without a change, still says the same to the server.
interface Seed<B = JsonObject> { readonly name: string; readonly label: string; readonly body: B }
const SEED = path.resolve(import.meta.dirname, '../../../../../apps/sales/seed');
const list = <B = JsonObject>(kind: string): readonly Seed<B>[] =>
  fs.readdirSync(path.join(SEED, kind)).flatMap((f) => JSON.parse(fs.readFileSync(path.join(SEED, kind, f), 'utf8')) as Seed<B> | Seed<B>[]);
const sets = new Map(list('globalValueSet').map((s) => [s.name, s.body]));
const partOf = (d: Seed<unknown>): readonly [string, string] => { const at = d.name.indexOf('.'); return [d.name.slice(0, at), d.name.slice(at + 1)]; };
const without = (body: object, ...keys: readonly string[]): object => Object.fromEntries(Object.entries(body).filter(([k, v]) => !keys.includes(k) && v !== null));

describe('opening and saving a design changes nothing', () => {
  const fields = list('field');
  const meaning = (d: Seed, body: JsonObject) => {
    const [object, name] = partOf(d);
    const { label: _, ...field } = fieldFromDesign({ object, name, label: d.label, body, locked: false, designId: 'x' }, (set) => sets.get(set));
    return field;
  };
  it('has all the fields', () => expect(fields.length).toBeGreaterThan(200));
  it.each(fields.map((d) => [d.name, d] as const))('%s', (name, d) => {
    const draft = draftOf(partOf(d)[1], d.label, d.body);
    const custom = name.endsWith('__c');
    expect(meaning(d, custom ? bodyOf(draft, d.body) : standardBodyOf(draft, d.body))).toEqual(meaning(d, d.body));
    expect(detailProblems(draft, custom ? { nameLocked: true } : { nameLocked: true, standard: true })).toEqual({});
  });

  it.each(list<LayoutBody>('layout').map((d) => [d.name, d.body] as const))('layout %s', (_name, body) => {
    const after = layoutBody(layoutDraft(body), body) as unknown as LayoutBody;
    const slots = (b: LayoutBody) => b.layoutSections.map((s) => [s.label, s.style, s.detailHeading !== false, s.editHeading !== false, s.layoutColumns.map((c) => (c.layoutItems ?? []).filter((i) => i.field || i.emptySpace).map((i) => (i.field ? [i.field, i.behavior ?? 'Edit'] : 'space')))]);
    expect(slots(after)).toEqual(slots(body));
    expect(after.relatedLists ?? []).toEqual(body.relatedLists ?? []);
    const actions = (b: LayoutBody) => [...b.platformActionList?.platformActionListItems ?? []].sort((x, y) => x.sortOrder - y.sortOrder).map((a) => [a.actionName, a.actionType]);
    expect(actions(after)).toEqual(actions(body));
  });

  it.each(list<QuickActionBody>('quickAction').map((d) => [d.name, d] as const))('action %s', (_name, d) => {
    const [object, name] = partOf(d);
    const after = actionBody(actionDraft(d.label, name, d.body, object), object, d.body) as object as QuickActionBody;
    expect(without(after, 'quickActionLayout')).toMatchObject(without(d.body, 'quickActionLayout', 'label'));
    const items = (b: QuickActionBody) => (b.quickActionLayout?.quickActionLayoutColumns ?? []).map((c) => (c.quickActionLayoutItems ?? []).map((i) => i['field'] ?? null));
    if (d.body.quickActionLayout) expect(items(after)).toEqual(items(d.body));
  });

  it.each(list<PathBody>('path').map((d) => [d.name, d] as const))('path %s', (_name, d) => {
    const after = pathBody(pathDraft(d.label, partOf(d)[1], d.body), partOf(d)[0], d.body) as unknown as PathBody;
    expect(after.pathAssistantSteps.map((s) => [s.picklistValueName, s.fieldNames ?? [], s.info ?? ''])).toEqual(d.body.pathAssistantSteps.map((s) => [s.picklistValueName, s.fieldNames ?? [], s.info ?? '']));
    expect(after.active).toBe(d.body.active);
  });
});
