import { describe, expect, it } from 'vitest';
import { valueWords } from '../../src/page-engine/value-words.js';
import { quickly } from '../support/quickly.js';
import type { PageBody } from '../../src/contracts.js';
import {
  findItem, headerActions, insertItem, newComponent, pageChanges, removeItem, setProperty, setRule, textOf, validatePage, withUsualButtons,
} from '../../src/page-engine/index.js';
import { leadPage } from './pages.js';

const PANEL = 'force_highlightsPanel';
const PATH = 'runtime_sales_pathassistant_pathAssistant';
const place = (page: PageBody, name: string, region = 'main'): { page: PageBody; id: string } => {
  const made = newComponent(page, name);
  return { page: insertItem(page, region, 0, made), id: made.item.componentInstance!.identifier };
};

it('a new component starts with its usual values, and one that is on a page without them reads as before', () => {
  const start = (name: string, property: string): string => { const { page, id } = place(leadPage(), name); return textOf(findItem(page, id)!.component!, property); };
  const old = (componentName: string, property: string): string => textOf({ componentName, identifier: 'old', componentInstanceProperties: [], visibilityRule: null }, property);
  const LIST = 'flexipage:filterListCard';
  expect(['entityName', 'enableInlineEdit', 'hideSearchBar'].map((p) => [start(LIST, p), old(LIST, p)])).toEqual([['Lead', ''], ['true', 'false'], ['false', 'true']]);
  const DUPLICATES = 'runtime_sales_merge:mergeCandidatesPreviewCard';
  expect([start(DUPLICATES, 'displayOption'), old(DUPLICATES, 'displayOption')]).toEqual(['Both', 'Card']);
});

describe('what changed on a page, in the words of the App Builder', () => {
  it('says nothing about the same page', () => {
    expect(pageChanges(leadPage(), leadPage())).toEqual([]);
  });

  it('names what was added, removed and moved, and not what came with it', () => {
    const before = leadPage();
    const text = place(before, 'flexipage:richText');
    expect(pageChanges(before, text.page)).toEqual([expect.stringMatching(/^Added Rich Text to /)]);
    expect(pageChanges(text.page, before)).toEqual([expect.stringMatching(/^Removed Rich Text from /)]);
    expect(pageChanges(before, place(before, 'flexipage:tabset').page)).toEqual([expect.stringMatching(/^Added Tabs to /)]);
    expect(pageChanges(before, removeItem(before, PATH))).toEqual([expect.stringMatching(/^Removed /)]);
  });

  it('names a setting by its label, and counts the rows of a list', () => {
    const page = setProperty(setProperty(leadPage(), PANEL, 'enableActionsConfiguration', true), PANEL, 'actionNames', ['Edit', 'Delete']);
    const next = setProperty(page, PANEL, 'actionNames', ['Edit', 'Clone', 'PrintableView']);
    expect(pageChanges(page, next)).toEqual([expect.stringMatching(/^Highlights Panel: .*2 added, 1 removed$/)]);
    expect(pageChanges(page, setProperty(page, PANEL, 'actionNames', ['Delete', 'Edit']))).toEqual([expect.stringMatching(/order changed$/)]);
  });

  it('says when a rule about who sees it changed', () => {
    const page = leadPage();
    const next = setRule(page, PATH, { booleanFilter: null, criteria: [{ leftValue: '{!$User.Role}', operator: 'EQUAL', rightValue: 'owner' }] });
    expect(pageChanges(page, next)).toEqual([expect.stringMatching(/visibility changed$/)]);
  });

  it('never shows a name from inside the page file', () => {
    const start = leadPage();
    const tabs = place(start, 'flexipage:tabset');
    const text = place(tabs.page, 'flexipage:richText');
    for (const [a, b] of [[start, tabs.page], [tabs.page, text.page], [text.page, tabs.page]] as const) {
      for (const line of pageChanges(a, b)) expect(line).not.toMatch(/flexipage|Facet|flexiPageRegions|\$/);
    }
  });
});

describe('the buttons of a page layout', () => {
  const described = { name: 'Room__c' };
  it('a layout without a list has the usual ones, and a list that is empty stays empty', () => {
    expect(headerActions('Room__c', withUsualButtons(described, { layoutSections: [] } as never))).toEqual(['Edit', 'Delete', 'Clone', 'PrintableView']);
    expect(headerActions('Room__c', withUsualButtons(described, { layoutSections: [], platformActionList: { platformActionListItems: [] } } as never))).toEqual([]);
  });
});

describe('actions that no longer exist', () => {
  const withAction = (name: string): PageBody => setProperty(setProperty(leadPage(), PANEL, 'enableActionsConfiguration', true), PANEL, 'actionNames', ['Edit', name]);
  const about = (page: PageBody, there: (kind: string) => boolean): string[] => validatePage(page, { has: (kind) => there(kind) }).filter((p) => /no longer exists/.test(p.message) && p.property === 'actionNames').map((p) => p.message);
  it('a custom button counts as one, like a quick action', () => {
    expect(about(withAction('Lead.Open_Map'), (kind) => kind === 'button')).toEqual([]);
    expect(about(withAction('Lead.Open_Map'), (kind) => kind === 'quickAction')).toEqual([]);
    expect(about(withAction('Lead.Open_Map'), (kind) => kind !== 'button' && kind !== 'quickAction')).toHaveLength(1);
  });
});

it('the words of a formatted text are found at once, also when it is full of marks without an end', () => {
  const words = (html: string): string => valueWords({ kind: 'richText' } as never, html, {} as never);
  expect(words('<p>Call <b>before</b>&nbsp;noon</p>')).toBe('Call before noon');
  quickly((n) => expect(words('<'.repeat(n))).toBe('<'.repeat(n)));
});
