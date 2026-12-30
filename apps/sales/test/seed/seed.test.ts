import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject } from '@sales-suite/platform';
import { LIST_SETTINGS, PROGRAM_TEXTS, RECORD_SETTINGS } from '@sales-suite/platform/page-engine';
import { loadSeed, readSeed, type SeedFile } from '../../src/seed/index.js';
import { serverWorld, type ServerWorld } from '../server/world.js';

const seed = readSeed();
const of = (kind: SeedFile['kind']): SeedFile[] => seed.filter((d) => d.kind === kind);
const names = (kind: SeedFile['kind']): string[] => of(kind).map((d) => d.name);
const body = (kind: SeedFile['kind'], name: string): any => of(kind).find((d) => d.name === name)!.body;

describe('the designs that come with the program', () => {
  it('are there once each', () => {
    const keys = seed.map((d) => `${d.kind} ${d.name}`.toLowerCase());
    expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([]);
  });

  it('have the app with its tabs in order', () => {
    expect(names('app')).toEqual(['Sales']);
    expect(body('app', 'Sales').tabs.map((name: string) => body('tab', name).label)).toEqual(['Home', 'Leads', 'Accounts', 'Contacts', 'Opportunities', 'Tasks', 'Calendar', 'Notes', 'Campaigns', 'Reports', 'Dashboards']);
  });

  it('have the stages, the reports, the dashboard and the automation', () => {
    expect(body('field', 'Opportunity.StageName').valueSet.valueSetDefinition.value.map((v: JsonObject) => v['label'])).toEqual(['Prospecting', 'Qualification', 'Proposal', 'Negotiation', 'Closed Won', 'Closed Lost']);
    expect(of('report').map((r) => r.label).sort()).toEqual(['Closed won this quarter', 'Open leads by status', 'Pipeline by stage', 'Tasks due']);
    expect(of('dashboard').map((r) => r.label)).toEqual(['Sales Overview']);
    expect(new Set(body('dashboard', 'Sales_Overview').dashboardGridComponents.map((c: any) => c.dashboardComponent.report))).toEqual(new Set(names('report')));
    expect(names('flow')).toEqual(['Won_Opportunity_Follow_Up']);
  });

  it('have the fields of a lead', () => {
    const fields = names('field');
    for (const field of ['LastName', 'FirstName', 'Company', 'Title', 'Phone', 'Email', 'Address', 'LeadSource', 'Status', 'Rating', 'Industry', 'NumberOfEmployees', 'AnnualRevenue', 'OwnerId', 'Description']) expect(fields).toContain(`Lead.${field}`);
  });

  it('name on every object the layout and the highlights that are there', () => {
    expect(of('object').flatMap((o) => (o.body['layoutAssignment'] ? [`${o.name}.${String(o.body['layoutAssignment'])}`] : [])).sort()).toEqual(names('layout').sort());
    expect(of('object').flatMap((o) => (o.body['compactLayoutAssignment'] ? [`${o.name}.${String(o.body['compactLayoutAssignment'])}`] : [])).sort()).toEqual(names('compactLayout').sort());
  });

  it('have every setting and every text of the engine', () => {
    expect(names('setting').sort()).toEqual([...RECORD_SETTINGS, ...LIST_SETTINGS].map((s) => s.name).sort());
    expect(names('text').sort()).toEqual(PROGRAM_TEXTS.map((t) => t.name).sort());
  });

  it('mention no field that is missing', () => {
    const own = new Map(names('object').map((object) => [object, new Map(of('field').filter((f) => f.name.startsWith(`${object}.`)).map((f) => [f.name.slice(object.length + 1), [f.body['referenceTo'] ?? []].flat() as string[]]))]));
    for (const [object, fields] of own) {
      for (const always of ['Id', 'Name', 'CreatedDate', 'LastModifiedDate']) fields.set(always, []);
      for (const person of ['CreatedById', 'LastModifiedById', 'OwnerId']) fields.set(person, ['User']);
      const nameField = (body('object', object).nameField as { name?: string }).name;
      if (nameField) fields.set(nameField, []);
    }
    const exists = (object: string, path: string): boolean => {
      const [head, ...rest] = path.split('.') as [string, ...string[]];
      const fields = own.get(object)!;
      return rest.length === 0 ? fields.has(head) : (fields.get(`${head}Id`) ?? []).some((target) => exists(target, rest.join('.')));
    };
    const missing: string[] = [];
    const look = (design: SeedFile, object: string, paths: readonly string[]): void => { for (const path of paths) if (!exists(object, path)) missing.push(`${design.kind} ${design.name}: ${object}.${path}`); };
    const all = (value: unknown, key: string): string[] => (Array.isArray(value) ? value.flatMap((v) => all(v, key)) : typeof value === 'object' && value !== null ? Object.entries(value).flatMap(([k, v]) => (k === key ? [v].flat().map(String) : all(v, key))) : []);
    for (const design of seed) {
      const object = design.name.split('.')[0]!;
      if (design.kind === 'layout') {
        look(design, object, all(design.body['layoutSections'], 'field'));
        for (const list of design.body['relatedLists'] as { relatedList: string; fields?: string[] }[]) {
          const [child, by] = list.relatedList.split('.');
          if (by) look(design, child!, [by, ...(list.fields ?? [])]);
        }
      }
      if (design.kind === 'quickAction') look(design, object, all(design.body['quickActionLayout'], 'field'));
      if (design.kind === 'compactLayout') look(design, object, all(design.body, 'fields'));
      if (design.kind === 'listView') look(design, object, [...design.body['columns'] as string[], ...all(design.body['filters'], 'field'), ...all(design.body, 'sortField')]);
      if (design.kind === 'searchLayout') look(design, object, [...all(design.body, 'searchFields'), ...all(design.body, 'fields')]);
      if (design.kind === 'path') look(design, object, [String(design.body['picklistField']), ...all(design.body, 'fieldNames')]);
    }
    // The people of an event are kept apart from it.
    expect(missing).toEqual(['quickAction Event.NewEvent: Event.Attendees']);
  });
});

describe('the designs in the program', () => {
  let world: ServerWorld;
  beforeAll(async () => { world = await serverWorld(); }, 120_000);
  afterAll(() => world.close());
  const store = () => ({ designs: world.core.platform.designs, context: (user: any, source: any) => world.core.platform.context(user, source, world.core.db) });

  it('are written once, and not again at the next start', async () => {
    expect(await loadSeed(store())).toEqual({ written: 0, unchanged: seed.length, keptByPeople: [], deletedByPeople: [] });
  });

  it('are brought up to date where nobody touched them, and never where a person changed them', async () => {
    const [designs, ctx] = [world.core.platform.designs, world.core.systemContext()];
    const mine = { kind: 'listView' as const, name: of('listView')[0]!.name };
    const other = of('listView')[1]!.name;
    const now = (await designs.get(ctx, mine))!;
    await designs.save(ctx, { ...mine, label: 'My own list', body: now.body, baseVersion: now.version });
    const next = seed.map((d) => (d.kind === 'listView' && [mine.name, other].includes(d.name) ? { ...d, label: 'New from the build' } : d));
    expect(await loadSeed(store(), next)).toEqual({ written: 1, unchanged: seed.length - 2, keptByPeople: [`listView ${mine.name}`], deletedByPeople: [] });
    expect((await designs.get(ctx, mine))!.label).toBe('My own list');
    expect((await designs.get(ctx, { kind: 'listView', name: other }))!.label).toBe('New from the build');
  });

  it('give an app that a person changed only the new tabs, each at its place, and only once', async () => {
    const [designs, ctx] = [world.core.platform.designs, world.core.systemContext()];
    const ref = { kind: 'app' as const, name: 'Sales' };
    const tabs = async () => (await designs.get(ctx, ref))!.body['tabs'];
    const save = async (list: readonly string[]) => { const app = (await designs.get(ctx, ref))!; await designs.save(ctx, { ...ref, label: 'My Sales', body: { ...app.body, tabs: [...list] }, baseVersion: app.version }); };
    const [home, leads, accounts, contacts] = body('app', 'Sales').tabs as string[];
    await save([home!, contacts!, accounts!, leads!]);
    const later: SeedFile = { ...of('tab')[0]!, name: 'Later_Tab', label: 'Later' };
    const next = [...seed.map((d) => (d.kind === 'app' ? { ...d, body: { ...d.body, tabs: [leads!, contacts!, 'Later_Tab'] } } : d)), later];
    expect((await loadSeed(store(), next)).keptByPeople).toContain('app Sales');
    expect(await tabs()).toEqual([home, contacts, 'Later_Tab', accounts, leads]);
    const { version, label } = (await designs.get(ctx, ref))!;
    expect(label).toBe('My Sales');
    await loadSeed(store(), next);
    expect((await designs.get(ctx, ref))!.version).toBe(version);
    await save([leads!]);
    await loadSeed(store(), next);
    expect(await tabs()).toEqual([leads]);
  });

  it('never come back once a person deleted them, also when the build has them differently', async () => {
    const [designs, ctx] = [world.core.platform.designs, world.core.systemContext()];
    const ref = { kind: 'report' as const, name: of('report')[0]!.name };
    await designs.remove(ctx, ref, { evenIfUsed: true });
    const next = seed.map((d) => (d.kind === ref.kind && d.name === ref.name ? { ...d, label: 'New from the build' } : d));
    expect((await loadSeed(store(), next)).deletedByPeople).toEqual([`report ${ref.name}`]);
    expect(await designs.get(ctx, ref)).toBeNull();
    await loadSeed(store());
  });

  it('have no formula, rule or lookup that fails', async () => {
    expect(await world.core.platform.schema.problems(world.core.systemContext())).toEqual([]);
  });

  it('have no problem that the App Builder would show', async () => {
    const found: unknown[] = [];
    for (const { kind, name, label, body: design } of seed) {
      const { status, body: answer } = await world.call('POST', '/builder/designs/check', { kind, name, label, body: design });
      if (status !== 200 || answer.problems.length > 0) found.push({ kind, name, status, answer });
    }
    expect(found).toEqual([]);
  }, 120_000);
});
