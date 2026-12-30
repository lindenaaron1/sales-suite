import { describe, expect, it } from 'vitest';
import { DASHBOARD_PALETTES, PALETTES, REPORT_PALETTES, inkOn, rangeColor, threeRanges } from '../charts';
import { arc, clip, extent, niceTicks, stackAt } from '../charts/scale';
import { rowTops, selectRange, visibleRange } from '../components/data-table/virtual';

describe('the table', () => {
  it('draws only the rows near the screen', () => {
    const tops = rowTops(5000, 37);
    expect(tops[5000]).toBe(185_000);
    expect(visibleRange(tops, 0, 400, 2)).toEqual({ start: 0, end: 13 });
    expect(visibleRange(tops, 37 * 100, 370, 0)).toEqual({ start: 100, end: 111 });
    expect(visibleRange(tops, 1e9, 400, 2)).toEqual({ start: 4998, end: 5000 });
    expect(visibleRange(rowTops(0, 37), 0, 400)).toEqual({ start: 0, end: 0 });
  });
  it('knows rows of different heights', () => {
    const tops = rowTops(4, 37, (i) => (i === 1 ? 100 : undefined));
    expect([...tops]).toEqual([0, 37, 137, 174, 211]);
    expect(visibleRange(tops, 130, 10, 0)).toEqual({ start: 1, end: 3 });
  });
  it('ticks a range both ways', () => {
    const ids = ['a', 'b', 'c', 'd'];
    expect(selectRange(ids, new Set(['a']), 'a', 'c', true)).toEqual(['a', 'b', 'c']);
    expect(selectRange(ids, new Set(['a', 'b', 'c']), 'c', 'b', false)).toEqual(['a']);
    expect(selectRange(ids, new Set(), 'gone', 'd', true)).toEqual(['d']);
    expect(selectRange(ids, new Set(['z']), null, 'a', true)).toEqual(['z', 'a']);
  });
});

describe('charts', () => {
  it('round numbers on the axis', () => {
    expect(niceTicks(0, 30)).toEqual([0, 10, 20, 30]);
    expect(niceTicks(0, 49)).toEqual([0, 10, 20, 30, 40, 50]);
    expect(niceTicks(-5, 12)).toEqual([-5, 0, 5, 10, 15]);
    expect(niceTicks(0, 0)).toEqual([0, 1]);
    expect(niceTicks(0, 0.3)).toEqual([0, 0.1, 0.2, 0.3]);
  });
  it('stacks up and down from zero', () => {
    const series = [{ name: 'a', values: [3, null] }, { name: 'b', values: [-2, 4] }, { name: 'c', values: [5, 1] }];
    expect(stackAt(series, 0)).toEqual([{ from: 0, to: 3 }, { from: 0, to: -2 }, { from: 3, to: 8 }]);
    expect(extent(series, 2, true)).toEqual([-2, 8]);
    expect(extent(series, 2, false)).toEqual([-2, 5]);
  });
  it('draws a full ring and cuts long names', () => {
    expect(arc(50, 50, 40, 20, 0, Math.PI * 2)).not.toContain('NaN');
    expect(clip('A long name indeed', 64)).toBe('A long na…');
    expect(clip('Short', 64)).toBe('Short');
  });
  it('readable text on every colour, and every palette in the lists', () => {
    expect(inkOn('#032D60')).toBe('#FFFFFF');
    expect(inkOn('#FCC003')).toBe('#181818');
    for (const colors of Object.values(PALETTES)) { expect(colors.length).toBeGreaterThanOrEqual(8); for (const c of colors) expect(c).toMatch(/^#[0-9A-F]{6}$/); }
    expect(PALETTES.aurora[0]).toBe('#3296ED');
    expect(DASHBOARD_PALETTES).toHaveLength(15);
    expect(REPORT_PALETTES.map((p) => p.label)).toEqual(['Default Palette', 'Brand', 'Gray Palette', 'Color Safe Palette']);
  });
  it('the stretch a value falls in', () => {
    const ranges = threeRanges(33, 80, 100);
    expect(rangeColor(10, ranges)).toBe('#EA001E');
    expect(rangeColor(33, ranges)).toBe('#FCC003');
    expect(rangeColor(500, ranges)).toBe('#2E844A');
    expect(rangeColor(5, [])).toBeUndefined();
  });
});
