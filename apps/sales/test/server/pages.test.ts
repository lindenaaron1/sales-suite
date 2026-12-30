import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject, PageBody, VisibilityRule } from '@sales-suite/platform';
import type { AddressListsView, LayoutView, ResolvedPage, SessionView } from '@sales-suite/platform/api';
import { allItems, insertItem, isVisible, newComponent, readPage, setProperty } from '@sales-suite/platform/page-engine';
import { serverWorld, type Answer, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => { world = await serverWorld({ leads: 4 }); }, 180_000);
afterAll(() => world.close());

const LEAD = '/builder/designs/page/Lead_Record_Page';
const ok = <T>(answer: Answer<T>): T => {
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body;
};
/** What a person gets when they open the lead. */
const opened = async (id: string): Promise<ResolvedPage> => ok(await world.call<ResolvedPage>('GET', `/pages/record/Lead/${id}`));
const componentsOf = (page: ResolvedPage) => allItems(readPage(page.page.body)).flatMap((i) => i.component ?? []);

/** The page with one more text at the top of the sidebar, and the name that text has on it. */
function withText(page: PageBody, visibilityRule: VisibilityRule | null = null): { readonly body: JsonObject; readonly id: string } {
  const { item, facets } = newComponent(page, 'flexipage:richText');
  const component = { ...item.componentInstance!, visibilityRule };
  return { body: insertItem(page, 'sidebar', 0, { item: { ...item, componentInstance: component }, facets }) as unknown as JsonObject, id: component.identifier };
}

describe('a page saved in the App Builder', () => {
  it('shows a component on one lead and not on another, by its rule', async () => {
    const [one, other] = [await world.lead(), await world.lead(1)];
    ok(await world.call('PATCH', `/records/Lead/${one}`, { values: { Website: 'https://example.com/made-up' } }));
    const page = ok(await world.call('GET', LEAD));
    const { body, id } = withText(readPage(page.body), { booleanFilter: null, criteria: [{ leftValue: '{!Record.Website}', operator: 'NOT_BLANK', rightValue: null }] });
    ok(await world.call('PUT', LEAD, { label: page.label, body, baseVersion: page.version }));

    const { user } = ok(await world.call<SessionView>('GET', '/session'));
    const shows = async (lead: string): Promise<boolean> => {
      const got = await opened(lead);
      const placed = componentsOf(got).find((c) => c.identifier === id);
      return isVisible(placed!.visibilityRule, { record: got.record!.values, user });
    };
    expect([await shows(one), await shows(other)]).toEqual([true, false]);
  });

  it('changes nothing for the person until it is activated; an activated one is there the next time a lead is opened', async () => {
    const lead = await world.lead();
    const before = await opened(lead);
    const { body, id } = withText({ ...readPage(before.page.body), masterLabel: 'Second Lead Page' });
    const { design } = ok(await world.call('POST', '/builder/designs', { kind: 'page', name: 'Second_Lead_Page', label: 'Second Lead Page', body }));
    expect(design.activeVersion).toBeNull();
    expect((await opened(lead)).page.name).toBe(before.page.name);

    ok(await world.call('POST', '/builder/designs/page/Second_Lead_Page/activate', { version: 1, assignment: [{ app: 'Sales', role: null }] }));
    const after = await opened(lead);
    expect(after.page.name).toBe('Second_Lead_Page');
    expect(componentsOf(after).map((c) => c.identifier)).toContain(id);
  });

  it('gives the action of an Action Button that stands nowhere else on the page', async () => {
    const lead = await world.lead();
    const page = ok(await world.call('GET', LEAD));
    const NAME = 'Lead.Rate_It';
    ok(await world.call('POST', '/builder/designs', { kind: 'quickAction', name: NAME, label: 'Rate it', body: { type: 'Update', label: 'Rate it', targetObject: 'Lead', quickActionLayout: { layoutSectionStyle: 'TwoColumnsLeftToRight', quickActionLayoutColumns: [{ quickActionLayoutItems: [{ field: 'Rating', uiBehavior: 'Edit', emptySpace: false }] }] } } }));
    ok(await world.call('POST', `/builder/designs/quickAction/${NAME}/activate`, { version: 1 }));
    const start = readPage(page.body);
    const clip = newComponent(start, 'c:actionButton');
    const withButton = setProperty(insertItem(start, 'sidebar', 0, clip), clip.item.componentInstance!.identifier, 'actionName', NAME);
    const names = async (name: string, body: PageBody): Promise<readonly string[]> => {
      ok(await world.call('POST', '/builder/designs', { kind: 'page', name, label: name, body }));
      return ok(await world.call<ResolvedPage>('GET', `/pages/record/Lead/${lead}?preview=${name}&version=1`)).actions.map((a) => a.name);
    };
    expect(await names('No_Button_Page', start)).not.toContain(NAME);
    expect(await names('Button_Page', withButton)).toContain(NAME);
  });
});

it('gives an address its countries and states, each state with its country', async () => {
  const { countries, states } = ok(await world.call<AddressListsView>('GET', '/address-lists'));
  expect(countries).toEqual(expect.arrayContaining(['United States', 'Canada']));
  expect(states).toEqual(expect.arrayContaining([{ name: 'Illinois', country: 'United States' }, { name: 'Ontario', country: 'Canada' }]));
});

it('gives a layout the path of its object, and none where there is none', async () => {
  const layout = async (object: string): Promise<LayoutView> => ok(await world.call<LayoutView>('GET', `/objects/${object}/layout`));
  expect((await layout('Opportunity')).path?.body).toMatchObject({ picklistField: 'StageName' });
  expect((await layout('Task')).path).toBeNull();
});
