import { describe, expect, it } from 'vitest';
import { formulaHints, formulaSlips, POWER_HINT } from '../../src/formula/hints.js';

const type = (path: string) => (/rate|probability/i.test(path) ? 'percent' as const : 'currency' as const);

describe('hints for a formula', () => {
  it.each(['1000*(1+0.05)^2', '2*3^2', 'Amount/2^2', '-2^2', '2^3*4', 'ROUND(2*Amount^2, 2)', 'IF(Amount > 1, 3*Amount^2, 0)'])('says that ^ comes after * and /: %s', (source) => {
    expect(formulaHints(source, () => null)).toEqual([POWER_HINT]);
  });

  it.each(['1000*((1+0.05)^2)', '(2*3)^2', '2*(3^2)', '(-2)^2', '2^-1', 'Amount^2+1', '1000*POWER(1.05, 2)', '2*3', '2*'])('has nothing to say: %s', (source) => {
    expect([...formulaHints(source, () => null), ...formulaSlips(source, () => null)]).toEqual([]);
  });

  it('says how a percent field counts, and in an automation how its result becomes a percent', () => {
    expect(formulaHints('Amount * Probability', type)).toEqual(['Probability: 50% counts as 0.5 in a formula, so write 0.1 for 10%.']);
    expect(formulaHints('{!$Record.Probability} + 10', type, { automation: true })).toEqual([expect.stringContaining('multiply it by 100: ({!$Record.Probability} + 0.1) * 100 turns 50% into 60%')]);
  });

  it('warns of a percent field beside a number above 1, and not of one that is used rightly', () => {
    expect(formulaSlips('{!$Record.Probability} + 10', type)).toEqual(['$Record.Probability: 50% counts as 0.5 in a formula, so 10 stands for 1000% here. Write 0.1 for 10%.']);
    expect(formulaSlips('7 < Rate__c', type)).toEqual([expect.stringContaining('Write 0.07 for 7%.')]);
    for (const right of ['(Rate__c + 0.1) * 100', 'Rate__c * 100', 'Amount * Rate__c + 10', 'Rate__c > 0.5', 'Amount > 10']) expect(formulaSlips(right, type)).toEqual([]);
  });

  it('says that a rule on a summary holds from the second save on', () => {
    expect(formulaHints('AND(Deals__c = 0, Amount > 1)', type, { summary: (path) => path === 'Deals__c' })).toEqual([expect.stringMatching(/^Deals__c: blank while a record is new/)]);
  });
});
