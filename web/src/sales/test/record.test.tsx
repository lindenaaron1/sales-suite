import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DescribeView, FlowScreenView, RecordView, ResolvedPage, SessionView } from '../../../../packages/platform/src/api.js';
import type { ComponentInstance, FieldDef, QuerySpec } from '../../../../packages/platform/src/contracts.js';
import { insertItem, newComponent, newPage } from '../../../../packages/platform/src/page-engine/index.js';
import { ToastProvider } from '../../ui';
import type { Crm } from '../api/client';
import { CrmProvider } from '../api/context';
import { HIGHLIGHTS } from '../components/highlights';
import { PageContext, type PageScope } from '../page/context';
import { failureOf, FlowBody, FlowButtons, hasButtons, type FlowRun } from '../record/FlowScreens';
import { dueTasks } from '../sales/tasks';
import { hasNoHome } from '../shell/routes';

const ME = '005000000000001AAA';
const session = { objects: [{ name: 'Lead', label: 'Lead', nameField: 'Name' }], user: { id: ME } } as unknown as SessionView;

describe('an automation that failed', () => {
  it('says why instead of loading for ever', () => {
    const refused = { finished: false, screen: null, errors: [{ field: null, message: 'Give a phone number.' }] } as unknown as FlowScreenView;
    const run = { screen: null, view: null, errors: [], problem: failureOf(refused) } as unknown as FlowRun;
    expect(renderToStaticMarkup(<FlowBody run={run} />)).toContain('Give a phone number.');
    expect(failureOf({ ...refused, errors: [] })).toBe('Something went wrong. Try again.');
  });
});

describe('an automation that asks before it runs', () => {
  it('shows the question with its buttons and nothing else; "Not now" only where there is something to close', () => {
    const run = { screen: null, view: null, errors: [], problem: null, question: 'Run it now?', runNow: () => undefined } as unknown as FlowRun;
    expect(renderToStaticMarkup(<FlowBody run={run} />)).toContain('Run it now?');
    expect(hasButtons(run)).toBe(true);
    const inWindow = renderToStaticMarkup(<FlowButtons run={run} onNotNow={() => undefined} />);
    expect([inWindow.includes('Not now'), inWindow.includes('Run it')]).toEqual([true, true]);
    const onPage = renderToStaticMarkup(<FlowButtons run={run} />);
    expect([onPage.includes('Not now'), onPage.includes('Run it')]).toEqual([false, true]);
  });
});

describe('the opportunity tasks of the Home page', () => {
  it('are the ones past due and due today, the oldest first; later ones are only counted', async () => {
    const task = (id: string, day: string, WhatId = '006A') => ({ id, values: { Subject: id, ActivityDate: day, WhatId } }) as unknown as RecordView;
    const asked: QuerySpec[] = [];
    const answers = [
      { records: [task('old', '2026-11-30'), task('late', '2026-12-04'), task('of a closed one', '2026-12-04', '006B'), task('today', '2026-12-05'), task('tomorrow', '2026-12-06')], today: '2026-12-05' },
      { records: [{ id: '006A', values: { Name: 'New roof' } }] },
    ];
    const crm = { query: (spec: QuerySpec) => Promise.resolve(answers[asked.push(spec) - 1]) } as unknown as Crm;
    const { due, upcoming } = await dueTasks(crm, ME);
    expect([due.map((t) => [t.id, t.opportunity]), upcoming]).toEqual([[['old', 'New roof'], ['late', 'New roof'], ['today', 'New roof']], 1]);
    expect(asked[0]).toMatchObject({ filters: expect.arrayContaining([{ field: 'OwnerId', operator: 'equals', value: ME }]), sort: [{ field: 'ActivityDate' }, { field: 'CreatedDate' }] });
  });
});

describe('the header of a lead', () => {
  it('has the first field as its title and the next six under it; the eighth is not shown', () => {
    const fields = ['Company', 'Contact', 'Phone', 'Address', 'Status', 'Attempts', 'Local Time', 'Source'];
    const display = Object.fromEntries(fields.map((f) => [f, `${f} value`]));
    const component: ComponentInstance = { componentName: 'force:highlightsPanel', identifier: 'header', visibilityRule: null, componentInstanceProperties: [] };
    const page = {
      resolved: { actions: [], layout: null, compactLayout: { body: { fields } } }, body: { flexiPageRegions: [] }, mode: 'edit', object: 'Lead', made: true, visibility: {},
      describe: { name: 'Lead', nameField: 'Name', fields: fields.map((name) => ({ name, label: name, type: 'string' }) as FieldDef) } as unknown as DescribeView,
      record: { id: '00Q000000000001AAA', object: 'Lead', values: display, display },
    } as unknown as PageScope;
    const Draw = HIGHLIGHTS.find((h) => h.name === 'force:highlightsPanel')!.draw;
    const header = renderToStaticMarkup(
      <CrmProvider crm={{} as Crm} session={session}><ToastProvider><PageContext.Provider value={page}><Draw component={component} place={{ region: 'header', index: 0 }} /></PageContext.Provider></ToastProvider></CrmProvider>,
    );
    expect(fields.filter((f) => header.includes(`${f} value`))).toEqual(fields.slice(0, 7));
    expect(/<h1[\s\S]*?<\/h1>/.exec(header)?.[0]).toContain('Company value');
  });
});

describe('the Home of an app a person built', () => {
  it('says so while there is none, and shows the one that was made', () => {
    const empty = newPage({ type: 'HomePage', object: null, label: 'Home', template: 'home:desktopTemplate' });
    const shown = (id: string, body = empty) => hasNoHome({ page: { id, body } } as unknown as Pick<ResolvedPage, 'page'>);
    const region = empty.flexiPageRegions[0]!.name;
    expect([shown('built-in:Standard_Home_Page'), shown('0Ab1'), shown('built-in:Standard_Home_Page', insertItem(empty, region, 0, newComponent(empty, 'flexipage:richText')))]).toEqual([true, false, false]);
  });
});
