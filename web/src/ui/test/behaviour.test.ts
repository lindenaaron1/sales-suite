import { describe, expect, it } from 'vitest';
import { moveDay } from '../components/calendar';
import { comboText } from '../components/combobox';
import { timeRows } from '../components/date-time';
import { shiftSelected } from '../components/dual-listbox';
import { fileIcon, fileSize } from '../components/files';
import { textProblem } from '../components/input';
import { tabsThatFit } from '../components/nav-bar';
import { stageState } from '../components/path';
import { fittingWords } from '../components/text-combobox';
import { toastTime } from '../components/toast';
import { visibleRows } from '../components/tree';
import { dropIndex, innermost, moveItem } from '../core/dnd';
import { TypedWord, moveAcross, moveIndex, typeAhead } from '../core/keys';
import { place } from '../core/overlay';

describe('a text box that offers the usual words', () => {
  it('offers what fits the text, and all of them while it is empty or holds one of them', () => {
    const words = ['Call', 'Send Letter', 'Send Quote', 'Other'];
    expect(fittingWords(words, '')).toEqual(words);
    expect(fittingWords(words, ' SEND ')).toEqual(['Send Letter', 'Send Quote']);
    expect(fittingWords(words, 'call')).toEqual(words);
    expect(fittingWords(words, 'Look at the brakes')).toEqual([]);
  });
});

describe('keyboard', () => {
  it('goes round and skips what is off', () => {
    expect(moveIndex('ArrowDown', 2, 3)).toBe(0);
    expect(moveIndex('ArrowUp', 0, 3)).toBe(2);
    expect(moveIndex('ArrowUp', -1, 3)).toBe(2);
    expect(moveIndex('ArrowDown', 0, 3, (i) => i === 1)).toBe(2);
    expect(moveIndex('End', 0, 3, (i) => i === 2)).toBe(1);
    expect(moveIndex('ArrowDown', 0, 2, () => true)).toBeNull();
    expect(moveIndex('x', 0, 3)).toBeNull();
    expect(moveIndex('Home', 0, 0)).toBeNull();
    expect(moveAcross('ArrowRight', 1, 2)).toBe(0);
    expect(moveAcross('ArrowDown', 1, 2)).toBeNull();
  });
  it('typing a letter', () => {
    const rows = ['Edit', 'Email', 'Delete'];
    expect(typeAhead(rows, 'e', 0)).toBe(1);
    expect(typeAhead(rows, 'e', 1)).toBe(0);
    expect(typeAhead(rows, 'em', 1)).toBe(1);
    expect(typeAhead(rows, 'z', 0)).toBeNull();
    const word = new TypedWord();
    word.add('e', 1000);
    expect(word.add('m', 1200)).toBe('em');
    expect(word.add('d', 2000)).toBe('d');
  });
  it('a space belongs to a word that is being typed', () => {
    const word = new TypedWord();
    expect(word.typing(1000)).toBe(false);
    word.add('n', 1000);
    expect(word.typing(1300)).toBe(true);
    expect(word.add(' ', 1300)).toBe('n ');
    expect(word.typing(2000)).toBe(false);
  });
  it('days of the calendar', () => {
    const day = { y: 2026, m: 12, d: 31 };
    expect(moveDay(day, 'ArrowRight', false)).toEqual({ y: 2027, m: 1, d: 1 });
    expect(moveDay(day, 'Home', false)).toEqual({ y: 2026, m: 12, d: 27 });
    expect(moveDay(day, 'PageDown', true)).toEqual({ y: 2027, m: 12, d: 31 });
    expect(moveDay(day, 'a', false)).toBeNull();
  });
});

describe('dragging', () => {
  const rows = [0, 40, 80].map((top) => ({ left: 0, top, width: 100, height: 40 }));
  it('finds the place', () => {
    expect(dropIndex(rows, 10, 5, 'y')).toBe(0);
    expect(dropIndex(rows, 10, 70, 'y')).toBe(2);
    expect(dropIndex(rows, 10, 500, 'y')).toBe(3);
    expect(dropIndex(rows, 10, 5, 'none')).toBe(3);
  });
  it('takes the innermost area', () => {
    const outer = { id: 'outer', rect: { left: 0, top: 0, width: 100, height: 100 } };
    const inner = { id: 'inner', rect: { left: 10, top: 10, width: 20, height: 20 } };
    expect(innermost([outer, inner], 15, 15)?.id).toBe('inner');
    expect(innermost([outer, inner], 50, 50)?.id).toBe('outer');
    expect(innermost([outer, inner], 500, 50)).toBeNull();
  });
  it('moves a row', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'a', 'c']);
    expect(moveItem(['a', 'b', 'c'], 0, 3)).toEqual(['b', 'c', 'a']);
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveItem(['a', 'b'], -1, 0)).toEqual(['a', 'b']);
  });
});

describe('placing a menu or a popover', () => {
  const view = { width: 1000, height: 600 };
  const size = { width: 200, height: 150 };
  it('opens below, and above when there is no room', () => {
    expect(place({ left: 100, top: 100, width: 80, height: 30 }, size, view, 'bottom', 'start')).toMatchObject({ side: 'bottom', left: 100, top: 132 });
    expect(place({ left: 100, top: 550, width: 80, height: 30 }, size, view, 'bottom', 'start')).toMatchObject({ side: 'top', top: 398 });
  });
  it('stays on the screen', () => {
    expect(place({ left: 950, top: 100, width: 40, height: 30 }, size, view, 'bottom', 'start').left).toBe(796);
  });
});

describe('parts', () => {
  it('the path', () => {
    const stages = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'w', label: 'Won', outcome: 'won' as const }, { id: 'l', label: 'Lost', outcome: 'lost' as const }];
    const all = (current: string): string[] => stages.map((_, i) => stageState(stages, current, i));
    expect(all('b')).toEqual(['complete', 'current', 'incomplete', 'incomplete']);
    expect(all('w')).toEqual(['complete', 'complete', 'won', 'incomplete']);
    expect(all('l')).toEqual(['incomplete', 'incomplete', 'incomplete', 'lost']);
    expect(all('unknown')).toEqual(['incomplete', 'incomplete', 'incomplete', 'incomplete']);
  });
  it('tabs that fit leave room for More', () => {
    expect(tabsThatFit([100, 100, 100], 300, 84)).toBe(3);
    expect(tabsThatFit([100, 100, 100], 290, 84)).toBe(2);
    expect(tabsThatFit([100, 100, 100], 50, 84)).toBe(0);
  });
  it('the order of the chosen list', () => {
    expect(shiftSelected(['a', 'b', 'c', 'd'], ['b', 'c'], -1)).toEqual(['b', 'c', 'a', 'd']);
    expect(shiftSelected(['a', 'b', 'c', 'd'], ['a', 'b'], -1)).toEqual(['a', 'b', 'c', 'd']);
    expect(shiftSelected(['a', 'b', 'c', 'd'], ['b', 'c'], 1)).toEqual(['a', 'd', 'b', 'c']);
  });
  it('picklists, files, trees, times, toasts, wrong entries', () => {
    const options = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }];
    expect(comboText(options, ['a'], false)).toBe('A');
    expect(comboText(options, ['a', 'b'], true)).toBe('2 options selected');
    expect(comboText(options, ['old value'], false)).toBe('old value');
    expect(fileIcon('Plan.PDF')).toBe('doctype:pdf');
    expect(fileIcon('strange.zzz')).toBe('doctype:unknown');
    expect(fileSize(500)).toBe('500 B');
    expect(fileSize(3_400_000)).toBe('3.2MB');
    const nodes = [{ id: 'a', label: 'A', children: [{ id: 'b', label: 'B' }] }, { id: 'c', label: 'C' }];
    expect(visibleRows(nodes, new Set()).map((r) => r.node.id)).toEqual(['a', 'c']);
    expect(visibleRows(nodes, new Set(['a'])).map((r) => [r.node.id, r.level, r.parent])).toEqual([['a', 1, null], ['b', 2, 'a'], ['c', 1, null]]);
    expect(timeRows(15)).toHaveLength(96);
    expect(timeRows(30)[1]).toEqual({ value: '00:30', label: '12:30 AM' });
    expect(toastTime({ variant: 'success' })).toBe(4800);
    expect(toastTime({ variant: 'success', hasLink: true })).toBe(9600);
    expect(toastTime({ variant: 'error' })).toBeNull();
    expect(textProblem('email', 'nope')).toBe('You have entered an invalid format.');
    expect(textProblem('email', '')).toBeNull();
    expect(textProblem('text', 'nope')).toBeNull();
  });
});
