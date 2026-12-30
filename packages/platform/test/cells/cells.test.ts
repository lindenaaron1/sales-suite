import { describe, expect, it } from 'vitest';
import { isForeignPhone, isNoValue, phoneCell, phoneE164Cell, stateCell } from '../../src/cells/index.js';

const each = <T>(cells: readonly string[], rule: (cell: string) => T): T[] => cells.map((cell) => rule(cell));

describe('the cell rules of every import', () => {
  it('writes a US phone one way', () => {
    const cells = ['5555550100', '5555550100.0', '15555550100', '1-555-555-0100', '+1 (555) 555-0100', '555.555.0100', "'+15555550100", ' (555) 555-0100 '];
    expect(new Set(each(cells, phoneCell))).toEqual(new Set(['(555) 555-0100']));
    expect(new Set(each(cells, phoneE164Cell))).toEqual(new Set(['+15555550100']));
  });

  it('reads an extension in every spelling of the lead files', () => {
    const cells = ['5555550100,1304', "'+15555550100ext1304", '+155555501001304', '555.555.0100 x1304', '555-555-0100 Ext. 1304', '(555) 555-0100 ext. 1304'];
    expect(new Set(each(cells, phoneCell))).toEqual(new Set(['(555) 555-0100 ext. 1304']));
    expect(new Set(each(cells, phoneE164Cell))).toEqual(new Set([null]));
    expect(phoneCell('+15555550100ext1234567890')).toBe('(555) 555-0100 ext. 1234567890');
  });

  it('never makes a US phone of a foreign number or of something else', () => {
    const cells = ['+44 20 5550 0100', '+442055500100', '+447700900123', '+61255500100', '+8613055500100', '+55555501001304', '0305550100', '555-0100', 'call the office', '555555010'];
    expect(new Set(each(cells, phoneCell))).toEqual(new Set([null]));
    expect(new Set(each(cells, phoneE164Cell))).toEqual(new Set([null]));
  });

  it('knows a stored foreign number', () => {
    expect(each(['+442055500100', '+44 20 5550 0100', '+4555500100'], isForeignPhone)).toEqual([true, true, true]);
    expect(each(['+15555550100', '+1 555 555 0100', '(555) 555-0100', '5555550100', ''], isForeignPhone)).toEqual(Array(5).fill(false));
  });

  it('takes a zero for a blank', () => {
    expect(each(['', ' ', '0', '0.0', '0.00', '0.'], isNoValue)).toEqual(Array(6).fill(true));
    expect(each(['10', '0.5', '00-0000001', 'none'], isNoValue)).toEqual(Array(4).fill(false));
    for (const rule of [phoneCell, phoneE164Cell]) expect([rule('0.0'), rule('0'), rule(''), rule(null), rule(undefined)]).toEqual(Array(5).fill(null));
  });

  it('takes a state by its code or its name', () => {
    expect(each(['il', 'IL', 'Illinois', 'ILLINOIS', ' illinois '], stateCell)).toEqual(Array(5).fill('Illinois'));
    expect(each(['', 'Elsewhere', 'ZZ', 'constructor'], stateCell)).toEqual(Array(4).fill(null));
  });
});
