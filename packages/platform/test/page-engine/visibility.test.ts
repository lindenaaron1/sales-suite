import { describe, expect, it } from 'vitest';
import type { FieldValue, RecordValues, VisibilityRule } from '../../src/contracts.js';
import { LogicProblem, isVisible, operatorsFor, parseLogic, ruleFields, ruleSource, type RuleOperator, type VisibilityContext } from '../../src/page-engine/index.js';

const context = (record: RecordValues | null, more: Partial<VisibilityContext> = {}): VisibilityContext => ({ record, user: { role: 'owner', values: { Title: 'Manager' } }, ...more });
const rule = (leftValue: string, operator: RuleOperator, rightValue: string | null = null): VisibilityRule => ({ booleanFilter: null, criteria: [{ leftValue, operator, rightValue }] });
const shows = (value: FieldValue, operator: RuleOperator, right: string | null = null): boolean => isVisible(rule('{!Record.X}', operator, right), context({ X: value }));

describe('visibility rules', () => {
  it('compares text without looking at capitals', () => {
    expect(shows('New', 'EQUAL', 'new')).toBe(true);
    expect(shows('New', 'NE', 'STOP')).toBe(true);
    expect(shows('Visit agreed', 'CONTAINS', 'VISIT')).toBe(true);
    expect(shows('New', 'CONTAINS', 'x')).toBe(false);
  });

  it('compares numbers as numbers, whether the server sends 9 or "9"', () => {
    for (const nine of [9, '9', '9.00']) {
      expect(shows(nine, 'LT', '10')).toBe(true);
      expect(shows(nine, 'GE', '9')).toBe(true);
      expect(shows(nine, 'GT', '1,000')).toBe(false);
      expect(shows(nine, 'EQUAL', '9')).toBe(true);
    }
    expect(shows(9, 'GT', 'abc')).toBe(false);
    expect([shows(1234.5, 'EQUAL', '1,234.50'), shows(15, 'EQUAL', '1,5'), shows(20, 'GT', '1,5')]).toEqual([true, false, false]);
  });

  it('compares days and moments', () => {
    expect(shows('2026-12-21', 'GE', '2026-12-21')).toBe(true);
    expect(shows('2026-12-21T17:00:00.000Z', 'EQUAL', '2026-12-21')).toBe(true);
    expect(shows('2026-12-21T17:00:00.000Z', 'LT', '2026-12-21T18:00:00Z')).toBe(true);
  });

  it('reads ticked and unticked', () => {
    expect(shows(true, 'EQUAL', 'true')).toBe(true);
    expect(shows(false, 'EQUAL', 'false')).toBe(true);
    expect(shows(true, 'NE', 'true')).toBe(false);
  });

  it('treats blanks as nothing, and offers "is not blank"', () => {
    expect(shows(null, 'EQUAL', null)).toBe(true);
    expect(shows(null, 'NE', '')).toBe(true);
    expect(shows(null, 'NE', 'New')).toBe(true);
    expect(shows(null, 'LT', '5')).toBe(false);
    expect(shows(null, 'NOT_BLANK')).toBe(false);
    expect(shows('x', 'NOT_BLANK')).toBe(true);
    expect(shows('', 'BLANK')).toBe(true);
    expect(shows(0, 'BLANK')).toBe(false);
  });

  it('looks at the person, the device, permissions and looked-up records', () => {
    const at = context({ 'Zone__r.Allowed__c': true }, { permissions: new Set(['Assign_Leads']) });
    expect(isVisible(rule('{!$User.Role}', 'EQUAL', 'Owner'), at)).toBe(true);
    expect(isVisible(rule('{!$User.Profile.Name}', 'EQUAL', 'member'), at)).toBe(false);
    expect(isVisible(rule('{!$User.Title}', 'CONTAINS', 'mana'), at)).toBe(true);
    expect(isVisible(rule('{!$Client.FormFactor}', 'EQUAL', 'Desktop'), at)).toBe(true);
    expect(isVisible(rule('{!$Client.FormFactor}', 'EQUAL', 'Large'), at)).toBe(true);
    expect(isVisible(rule('{!$Client.FormFactor}', 'NE', 'Phone'), at)).toBe(true);
    expect(isVisible(rule('{!$Permission.CustomPermission.Assign_Leads}', 'EQUAL', 'true'), at)).toBe(true);
    expect(isVisible(rule('{!Record.Zone__r.Allowed__c}', 'EQUAL', 'true'), at)).toBe(true);
    expect(isVisible(rule('{!Record.Gone__c}', 'EQUAL', 'true'), at)).toBe(false);
  });

  it('follows filter logic', () => {
    const three = (booleanFilter: string | null): VisibilityRule => ({ booleanFilter, criteria: ['A', 'B', 'C'].map((f) => ({ leftValue: `{!Record.${f}}`, operator: 'EQUAL', rightValue: 'true' })) });
    const at = context({ A: true, B: false, C: true });
    expect(isVisible(three(null), at)).toBe(false);
    expect(isVisible(three('1 AND (2 OR 3)'), at)).toBe(true);
    expect(isVisible(three('1 and not 2 and 3'), at)).toBe(true);
    expect(isVisible(three('1 AND 2 OR 3'), at)).toBe(false);
  });

  it('explains wrong logic', () => {
    expect(() => parseLogic('1 AND 2 OR 3', 3)).toThrow(LogicProblem);
    expect(() => parseLogic('1 AND 4', 2)).toThrow('uses filter 4');
    expect(() => parseLogic('1', 2)).toThrow('Filter 2 is not used');
    expect(() => parseLogic('(1 AND 2', 2)).toThrow('Check the filter logic');
  });

  it('knows which fields to fetch and which operators fit', () => {
    expect(ruleFields(rule('{!Record.Delivery_Region__r.Allowed__c}', 'EQUAL', 'true'))).toEqual(['Delivery_Region__r.Allowed__c']);
    expect(ruleSource('{!$User.Role}')).toEqual({ kind: 'user', path: 'Role' });
    expect(operatorsFor('string')).toContain('CONTAINS');
    expect(operatorsFor('currency')).not.toContain('CONTAINS');
    expect(operatorsFor('boolean')).toEqual(['EQUAL']);
  });
});

it('a rule with a long row of spaces is read at once', () => {
  for (const length of [2_000, 50_000]) {
    const began = performance.now();
    expect(ruleSource(`{!${' '.repeat(length)}`).kind).toBe('unknown');
    expect(performance.now() - began).toBeLessThan(1_000);
  }
  expect(ruleSource('{! Record.Status }')).toEqual({ kind: 'record', path: 'Status' });
}, 60_000);
