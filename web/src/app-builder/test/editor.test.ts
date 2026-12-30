import { describe, expect, it } from 'vitest';
import { allItems, findItem, regionNamed, type PageBody } from '../engine';
import { edit, isDirty, startEditor, type EditorAction, type EditorState } from '../pages/editor/state';
import { accepts, added, ancestorsOf, dropped, nameOfItem } from '../pages/editor/tree';
import { readPage } from '../engine';
import { seedBody } from './seed';

const leadPage = (): PageBody => readPage(seedBody('page', 'Lead_Record_Page'));
const start = (body = leadPage()): EditorState => startEditor({ name: 'Lead_Record_Page', body }, false);
const run = (s: EditorState, ...actions: EditorAction[]): EditorState => actions.reduce(edit, s);
const RICH = 'flexipage:richText';
const add = (s: EditorState, region: string, name = RICH, index = 0): EditorState => {
  const { body, select } = dropped(s.now.body, region, index, { kind: 'component', name });
  return edit(s, { type: 'edit', body, select });
};
const names = (body: PageBody, region: string): readonly string[] => (regionNamed(body, region)?.itemInstances ?? []).map((i) => i.componentInstance?.componentName ?? i.fieldInstance!.fieldItem);

describe('the page while it is edited', () => {
  it('drops a component, takes it back and puts it there again', () => {
    const before = start();
    const s = add(before, 'main');
    expect(names(s.now.body, 'main')[0]).toBe(RICH);
    expect(isDirty(s)).toBe(true);
    const back = edit(s, { type: 'undo' });
    expect(isDirty(back)).toBe(false);
    expect(back.selected).toBeNull();
    expect(edit(back, { type: 'redo' }).now).toBe(s.now);
  });

  it('counts the letters of one word as one step', () => {
    const s = start();
    const typed = (label: string): EditorAction => ({ type: 'edit', body: { ...s.now.body, masterLabel: label }, key: 'label' });
    const done = run(s, typed('L'), typed('Le'), typed('Lea'));
    expect(done.past).toHaveLength(1);
    expect(edit(done, { type: 'undo' }).now.body.masterLabel).toBe(s.now.body.masterLabel);
  });

  it('cuts and pastes, and gives the copy names of its own', () => {
    const s = add(start(), 'main');
    const id = s.selected!;
    const cut = edit(s, { type: 'cut' });
    expect(findItem(cut.now.body, id)).toBeUndefined();
    const twice = run(cut, { type: 'paste' }, { type: 'paste' });
    const ids = allItems(twice.now.body).filter((i) => i.component?.componentName === RICH).map((i) => i.component!.identifier);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(2);
  });

  it('pastes into the empty region that was clicked, and forgets it after that', () => {
    const tabset = add(start(), 'main', 'flexipage:tabset');
    const tab = allItems(tabset.now.body).filter((i) => i.component?.componentName === 'flexipage:tab' && ancestorsOf(tabset.now.body, i.component.identifier)[0] === tabset.selected).at(-1)!.component!;
    const region = tab.componentInstanceProperties.find((p) => p.name === 'body')!.value!;
    const withText = add(tabset, 'main');
    const aimed = run(withText, { type: 'copy' }, { type: 'target', region });
    expect(aimed.selected).toBeNull();
    const pasted = edit(aimed, { type: 'paste' });
    expect(names(pasted.now.body, region)).toEqual([RICH]);
    expect(pasted.target).toBeNull();
    expect(edit(aimed, { type: 'select', id: null }).target).toBeNull();
    expect(names(added(aimed.now.body, { region }, { kind: 'component', name: RICH })!.body, region)).toEqual([RICH]);
  });

  it('duplicates beside the original and leaves the clipboard alone', () => {
    const s = add(start(), 'main');
    const next = edit(s, { type: 'duplicate', id: s.selected! });
    expect(names(next.now.body, 'main').slice(0, 2)).toEqual([RICH, RICH]);
    expect(next.selected).not.toBe(s.selected);
    expect(next.clip).toBeNull();
  });

  it('opens the tab around something that is selected', () => {
    const tabset = add(start(), 'main', 'flexipage:tabset');
    const secondTab = allItems(tabset.now.body).filter((i) => i.component?.componentName === 'flexipage:tab' && ancestorsOf(tabset.now.body, i.component.identifier)[0] === tabset.selected).at(-1)!.component!.identifier;
    const inside = added(tabset.now.body, secondTab, { kind: 'component', name: RICH })!;
    expect(ancestorsOf(inside.body, inside.select)).toEqual([tabset.selected, secondTab]);
    const s = edit({ ...tabset, open: {} }, { type: 'edit', body: inside.body });
    expect(edit({ ...s, selected: null }, { type: 'select', id: inside.select }).open[tabset.selected!]).toBe(secondTab);
  });

  it('removes a tabset with everything in it', () => {
    const s = add(start(), 'main', 'flexipage:tabset');
    const before = s.now.body.flexiPageRegions.length;
    const next = edit(s, { type: 'remove' });
    expect(next.now.body.flexiPageRegions.length).toBeLessThan(before);
    expect(next.now.body).toEqual(start().now.body);
  });
});

describe('where things may go', () => {
  const page = leadPage();
  const region = { name: 'main', kind: 'region' } as const;
  it('keeps fields to columns of fields and components out of them', () => {
    expect(accepts(page, region, { kind: 'field', field: 'Phone' })).toBe(false);
    expect(accepts(page, region, { kind: 'component', name: RICH })).toBe(true);
    expect(accepts(page, { name: 'any', kind: 'fields' }, { kind: 'component', name: RICH })).toBe(false);
  });
  it('does not put a container into itself', () => {
    const s = add(start(), 'main', 'flexipage:tabset');
    const inner = allItems(s.now.body).find((i) => i.component && ancestorsOf(s.now.body, i.component.identifier).at(-1) === s.selected)!;
    expect(accepts(s.now.body, { name: inner.region, kind: 'part' }, { kind: 'placed', id: s.selected! })).toBe(false);
  });
  it('adds from the keyboard after the selected component', () => {
    const s = add(start(), 'main');
    const next = added(s.now.body, s.selected, { kind: 'component', name: RICH })!;
    expect(findItem(next.body, next.select)).toMatchObject({ region: 'main', index: 1 });
  });
  it('names an item as the palette does', () => {
    const s = add(start(), 'main');
    expect(nameOfItem(s.now.body, s.selected!, (f) => f)).toBe('Rich Text');
  });
});
