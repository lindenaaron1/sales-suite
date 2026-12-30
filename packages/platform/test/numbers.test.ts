import { afterEach, describe, expect, it } from 'vitest';
import { chooseCurrency } from '../src/money.js';
import { numberHint, readNumber } from '../src/numbers.js';
import { tidyCell } from '../src/import-export/imports/values.js';
import { quickly } from './support/quickly.js';

afterEach(() => { chooseCurrency(null); });

describe('a written number', () => {
  it('may have commas between groups of three digits, a dollar sign, a minus and an exponent', () => {
    const numbers = { '1234.5': 1234.5, '1,234.50': 1234.5, '$1,234,567.89': 1234567.89, '-$5': -5, '$-5': -5, ' 1000 ': 1000, '.5': 0.5, '5.': 5, '0.99': 0.99, '007': 7, '1e3': 1000, '1.5E-7': 1.5e-7, '+3': 3, '-0': 0 };
    expect(Object.keys(numbers).map((text) => readNumber(text))).toEqual(Object.values(numbers));
  });

  it('is none when a comma stands anywhere else, and never ten times as much', () => {
    const point = { '1,5': '1.5', '12,34': '12.34', '0,99': '0.99', '99,95': '99.95', '1234,50': '1234.50', '0,500': '0.500', '1.234,56': '1234.56', '1 234,50': '1234.50', '1,2345': '1.2345', '-1,5': '-1.5', '1.234.567,89 €': '1234567.89' };
    for (const [text, number] of Object.entries(point)) expect([text, readNumber(text), numberHint(text)]).toEqual([text, null, `Use a point for decimals, for example ${number}`]);
    // Nobody can tell what these mean.
    for (const text of ['1,2,3', '01,234', '1,234,5', '12,34,567']) expect([text, readNumber(text), numberHint(text)]).toEqual([text, null, 'Use a point for decimals, for example 1.5']);
    expect([readNumber(',5'), numberHint(',5')]).toEqual([null, null]);
    for (const text of ['', ' ', '-', '.', '$', 'many', '--5', '0x10', 'Infinity', '1e999', '5 apples']) expect([text, readNumber(text), numberHint(text)]).toEqual([text, null, null]);
  });

  it('has a hint with exactly what to type when only its sign, brackets or gaps are wrong', () => {
    const typed = { '€1,200': '1200', '€1,234.50': '1234.50', '1,200 €': '1200', '£3.50': '3.50', 'CHF 1,200': '1200', '1,200 USD': '1200', '-€1,200': '-1200', '($1,250.00)': '-1250.00', '(5)': '-5', '1.234.567': '1234567', '1 234': '1234', "1'234.50": '1234.50' };
    for (const [text, number] of Object.entries(typed)) expect([text, readNumber(text), numberHint(text)]).toEqual([text, null, `Write only the number: ${number}`]);
    for (const text of ['10.0.0.1', '555.555.0100', '12.31.2026', '1.5m', '€', 'EUROPE 5', '555-0100']) expect([text, readNumber(text), numberHint(text)]).toEqual([text, null, null]);
  });

  it.each([
    ['spaces', (n: number) => `-${' '.repeat(n)}x`], ['spaces between a sign and a bracket', (n: number) => `-$${' '.repeat(n)}(x`], ['digits', (n: number) => `${'1'.repeat(n)}x`],
    ['spaces after the digits', (n: number) => `1${' '.repeat(n)}x`], ['groups', (n: number) => `1${',111'.repeat(n / 4)}x`],
  ])('is refused at once when it is long: %s', (_, text) => {
    quickly((n) => {
      expect([readNumber(text(n)), numberHint(text(n))]).toEqual([null, null]);
      expect(tidyCell({ name: 'Amount__c', type: 'currency' } as never, text(n))).toBe(text(n));
    });
  });

  it('may have the sign of the chosen currency, as the program writes it', () => {
    chooseCurrency('EUR');
    expect(['€1,200', '€1,234.50', '-€5', '€ 5.25', '$7'].map((text) => readNumber(text))).toEqual([1200, 1234.5, -5, 5.25, 7]);
    expect([readNumber('£5'), numberHint('£5'), numberHint('1,200 €'), numberHint('€1,5')]).toEqual([null, 'Write only the number: 5', 'Write only the number: 1200', 'Use a point for decimals, for example 1.5']);
    chooseCurrency('CHF');
    expect(['CHF\u00a01,250.00', 'CHF 5'].map((text) => readNumber(text))).toEqual([1250, 5]);
  });

  it('is asked back when an amount can mean two sums', () => {
    for (const currency of ['USD', 'EUR', 'CHF']) {
      chooseCurrency(currency);
      for (const text of ['€1.200', '1.200 €', '€ 1.200', 'CHF 1.200']) expect([text, readNumber(text), numberHint(text)]).toEqual([text, null, 'This can mean 1200 or 1.2. Write only the number you mean']);
      expect(numberHint('-€1.250')).toBe('This can mean -1250 or -1.25. Write only the number you mean');
      expect(['$1.200', '1.200', '0.125'].map((text) => readNumber(text))).toEqual([1.2, 1.2, 0.125]);
    }
  });

  it('may have a percent sign only where a percentage is meant', () => {
    expect([readNumber('5%'), readNumber('5%', { percent: true }), readNumber('1,5%', { percent: true })]).toEqual([null, 5, null]);
    expect([numberHint('5%'), numberHint('5%', { percent: true }), numberHint('5')]).toEqual(['Write the number without a percent sign', null, null]);
  });
});
