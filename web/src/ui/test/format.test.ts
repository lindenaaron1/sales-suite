import { describe, expect, it } from 'vitest';
import {
  addMonths, addressLines, formatAddress, formatCurrency, formatDate, formatDateInput, formatDateTime, formatMulti, formatNumber, formatPercent, formatPhone, formatShort, formatTime,
  initials, inSentence, isEmail, momentAt, monthGrid, currencySign, dateProblem, numberProblem, parseDate, parseNumber, parseTime, telHref, timeAgo, wallClock, webHref,
} from '../format';

const ZONE = 'CST6CDT';

describe('numbers', () => {
  it('shows them in the usual form', () => {
    expect(formatNumber(1234567)).toBe('1,234,567');
    expect(formatNumber(1234.5, 2)).toBe('1,234.50');
    expect(formatCurrency(1234.5)).toBe('$1,234.50');
    expect(formatCurrency(-1234.5)).toBe('-$1,234.50');
    expect(formatCurrency(-0.001)).toBe('$0.00');
    expect(formatCurrency('98765.4', 0)).toBe('$98,765');
    expect(formatPercent(0.85)).toBe('0.85%');
    expect(formatPercent(12, 0)).toBe('12%');
    for (const f of [formatNumber, formatCurrency, formatPercent, formatShort]) { expect(f(null)).toBe(''); expect(f('')).toBe(''); expect(f('abc')).toBe(''); }
  });
  it('rounds half away from zero', () => {
    expect(formatCurrency(1.005)).toBe('$1.01');
    expect(formatCurrency(-2.675)).toBe('-$2.68');
  });
  it('shortens them for charts', () => {
    expect(formatShort(950)).toBe('950');
    expect(formatShort(1234567)).toBe('1.2M');
    expect(formatShort(999_999)).toBe('1M');
    expect(formatShort(999_500)).toBe('999.5K');
    expect(formatShort(-4_320_000_000, '$')).toBe('-$4.3B');
  });
  it('reads what a person types', () => {
    expect(parseNumber('$1,234.5')).toBe(1234.5);
    expect(parseNumber('1.5m')).toBe(1_500_000);
    expect(parseNumber('20k')).toBe(20_000);
    expect(parseNumber('(20)')).toBe(-20);
    expect(parseNumber('-$3')).toBe(-3);
    expect(parseNumber('12%', 'percent')).toBe(12);
    expect(parseNumber('$1,234,567.89')).toBe(1_234_567.89);
    expect(parseNumber('€1,234.50', 'currency', 'EUR')).toBe(1234.5);
    expect(parseNumber(formatCurrency(1234.5, 2, 'CHF'), 'currency', 'CHF')).toBe(1234.5);
    expect(parseNumber('  ')).toBeNull();
    for (const bad of ['abc', '1.2.3', '(20', '.', '-', '12x']) expect(parseNumber(bad)).toBeUndefined();
  });
  it('refuses a comma that is no separator of thousands, instead of dropping it', () => {
    for (const [typed, number] of [['1,5', '1.5'], ['1,2,3', '1.5'], ['1 234,50', '1234.50'], ['1.234,50 €', '1234.50'], ['1.234.567,89', '1234567.89'], ['12,34,567', '1.5'], ['1,2345', '1.2345']] as const) {
      expect([typed, parseNumber(typed, 'currency')]).toEqual([typed, undefined]);
      expect([typed, numberProblem(typed, 'currency')]).toEqual([typed, `Use a point for decimals, for example ${number}`]);
    }
    expect(numberProblem('abc')).toBe('Enter a valid value.');
    expect([numberProblem('5%', 'currency'), numberProblem('5%', 'percent')]).toEqual(['Enter an amount, not a percentage.', null]);
  });
  it('refuses a first group that starts with 0, which is a comma for decimals too', () => {
    for (const [typed, number] of [['0,500', '0.500'], ['01,234', '1.5'], ['000,500', '1.5']] as const) expect([typed, parseNumber(typed), numberProblem(typed)]).toEqual([typed, undefined, `Use a point for decimals, for example ${number}`]);
  });
  it('says what to type for an amount with the sign of another currency, and asks which of two sums is meant', () => {
    expect([parseNumber('€1,200', 'currency'), numberProblem('€1,200', 'currency')]).toEqual([undefined, 'Write only the number: 1200']);
    expect([parseNumber('€1,200', 'currency', 'EUR'), numberProblem('€1,200', 'currency', 2, 'EUR')]).toEqual([1200, null]);
    expect(numberProblem('1,200 €', 'currency', 2, 'EUR')).toBe('Write only the number: 1200');
    expect([parseNumber('€1.200', 'currency', 'EUR'), numberProblem('€1.200', 'currency', 2, 'EUR')]).toEqual([undefined, 'This can mean 1200 or 1.2. Write only the number you mean']);
    expect([parseNumber('1.200', 'currency', 'EUR'), parseNumber('$1.200', 'currency')]).toEqual([1.2, 1.2]);
  });
  it('takes numbers of a hundred billion and more', () => {
    for (const [typed, number] of [['99999999999', 99_999_999_999], [String(1e11), 1e11], ['123456789012', 123_456_789_012], ['4006381333931', 4_006_381_333_931], ['250b', 2.5e11], ['-$123,456,789,012', -123_456_789_012]] as const) {
      expect([typed, parseNumber(typed, 'currency')]).toEqual([typed, number]);
      for (const places of [0, 2]) expect([typed, places, numberProblem(typed, 'currency', places)]).toEqual([typed, places, null]);
    }
    expect([parseNumber('123456789012.25'), numberProblem('123456789012.25', 'currency', 2), numberProblem('123456789012.5', 'number', 0)]).toEqual([123_456_789_012.25, null, 'This field holds whole numbers only.']);
    expect([formatNumber(4_006_381_333_931), formatCurrency(123_456_789_012.345), formatNumber(1.5e-7, 2)]).toEqual(['4,006,381,333,931', '$123,456,789,012.35', '0.00']);
  });
  it('says when a field holds fewer decimals, instead of rounding', () => {
    expect(numberProblem('100.55', 'currency', 0)).toBe('This field holds whole numbers only.');
    expect(numberProblem('1.234', 'percent', 2)).toBe('This field holds 2 decimal places.');
    expect(numberProblem('1.25', 'number', 1)).toBe('This field holds 1 decimal place.');
    expect([numberProblem('100.550', 'currency', 2), numberProblem('1.2345k', 'number', 1), numberProblem('0.123456', 'number', null), numberProblem('', 'number', 0)]).toEqual([null, null, null, null]);
  });
  it('writes other currencies as they are written', () => {
    expect([formatCurrency(1234567.5, 2, 'CHF'), formatCurrency(-5, 2, 'SEK'), formatCurrency(1234.5, 2, 'EUR')]).toEqual(['CHF\u00a01,234,567.50', '-SEK\u00a05.00', '€1,234.50']);
    expect([formatCurrency(1234, 2, 'JPY'), formatCurrency(1234.5, 2, 'JPY')]).toEqual(['¥1,234', '¥1,234.50']);
    expect(currencySign('CAD')).toBe('CA$');
  });
});

describe('dates and times', () => {
  it('shows them in the usual form', () => {
    expect(formatDate('2026-12-31')).toBe('12/31/2026');
    expect(formatDateInput('2026-12-31')).toBe('Dec 31, 2026');
    expect(formatDateTime('2026-12-31T20:30:00.000Z', ZONE)).toBe('12/31/2026, 2:30 PM');
    expect(formatDateTime('2027-01-01T05:59:00.000Z', ZONE)).toBe('12/31/2026, 11:59 PM');
    expect(formatTime('00:05')).toBe('12:05 AM');
    expect(formatTime('12:00:00.000Z')).toBe('12:00 PM');
    expect(formatDate('2026-02-30')).toBe('');
    expect(formatDate(null)).toBe('');
  });
  it('reads what a person types', () => {
    const today = { y: 2026, m: 12, d: 31 };
    for (const [typed, iso] of [['12/31/26', '2026-12-31'], ['1/5', '2026-01-05'], ['Jan 5, 2027', '2027-01-05'], ['january 5 2027', '2027-01-05'], ['1/5/75', '1975-01-05'], ['today', '2026-12-31'], ['Tomorrow', '2027-01-01'], ['2027-03-04', '2027-03-04']] as const) expect(parseDate(typed, today)).toBe(iso);
    expect(parseDate('', today)).toBeNull();
    for (const bad of ['2/30/2027', '13/1/2027', 'soon', 'xyz 5']) expect(parseDate(bad, today)).toBeUndefined();
    expect(dateProblem('2/30/2027', today)).toBe("This date doesn't exist.");
    expect(dateProblem('2027-02-30', today)).toBe("This date doesn't exist.");
    expect(dateProblem('31/12/2026', today)).toMatch(/month comes first/);
    // Some people read 3.4.2026 as March, others as April.
    for (const typed of ['3.4.2026', '31.12.2026', 'soon']) expect([typed, parseDate(typed, today), dateProblem(typed, today)]).toEqual([typed, undefined, 'Enter a date like Dec 31, 2026 or 12/31/2026.']);
    expect([dateProblem('', today), dateProblem('12/31', today)]).toEqual([null, null]);
    for (const [typed, iso] of [['2:30 PM', '14:30'], ['2:30p', '14:30'], ['2pm', '14:00'], ['12 am', '00:00'], ['12:15 p.m.', '12:15'], ['14:30', '14:30']] as const) expect(parseTime(typed)).toBe(iso);
    for (const bad of ['25:00', '13 pm', '7', 'noonish', '1:75']) expect(parseTime(bad)).toBeUndefined();
  });
  it('goes from the clock on the wall to the moment and back, also when the clocks change', () => {
    const at = (iso: string, h: number, min: number): string => { const [y, m, d] = iso.split('-').map(Number) as [number, number, number]; return momentAt({ date: { y, m, d }, time: { h, min } }, ZONE); };
    expect(at('2026-12-31', 14, 30)).toBe('2026-12-31T20:30:00.000Z');
    expect(at('2026-07-01', 14, 30)).toBe('2026-07-01T19:30:00.000Z');
    expect(at('2026-03-08', 1, 59)).toBe('2026-03-08T07:59:00.000Z');
    expect(at('2026-03-08', 3, 0)).toBe('2026-03-08T08:00:00.000Z');
    // 2:30 does not exist that night: it becomes 3:30.
    expect(formatDateTime(at('2026-03-08', 2, 30), ZONE)).toBe('3/8/2026, 3:30 AM');
    // 1:30 comes twice: the first one.
    expect(at('2026-11-01', 1, 30)).toBe('2026-11-01T06:30:00.000Z');
    expect(wallClock('nonsense', ZONE)).toBeNull();
    expect(wallClock('', ZONE)).toBeNull();
  });
  it('lays out a month and steps through months', () => {
    const grid = monthGrid(2027, 2);
    expect(grid[0]![0]).toEqual({ y: 2027, m: 1, d: 31 });
    expect(grid.at(-1)![6]).toEqual({ y: 2027, m: 3, d: 6 });
    expect(addMonths({ y: 2026, m: 12, d: 31 }, 2)).toEqual({ y: 2027, m: 2, d: 28 });
    expect(addMonths({ y: 2026, m: 1, d: 15 }, -1)).toEqual({ y: 2025, m: 12, d: 15 });
  });
  it('says how long ago', () => {
    const now = 1_000_000_000_000;
    expect(timeAgo(now - 5_000, now)).toBe('a few seconds ago');
    expect(timeAgo(now - 60_000, now)).toBe('a minute ago');
    expect(timeAgo(now - 3_600_000, now)).toBe('an hour ago');
    expect(timeAgo(now - 3 * 86_400_000, now)).toBe('3 days ago');
  });
});

describe('texts', () => {
  it('phone numbers', () => {
    for (const typed of ['5555550142', '555-555-0142', '+1 555 555 0142', '1 (555) 555.0142']) expect(formatPhone(typed)).toBe('(555) 555-0142');
    for (const kept of ['555-0142', '+44 20 5550 0142', '555-555-0142 x12', '']) expect(formatPhone(kept)).toBe(kept);
    expect(telHref('(555) 555-0142')).toBe('tel:+15555550142');
    for (const typed of ['(555) 555-0158 ext. 101', '555-555-0158 x101', '+1 555 555 0158,101', '555.555.0158 extension 101']) expect(telHref(typed)).toBe('tel:+15555550158,101');
    for (const none of ['12', '555-0142', '+447700900123', '', null]) expect(telHref(none)).toBeNull();
  });
  it('addresses, picklists, links', () => {
    expect(addressLines({ street: '1 Example Way\nFloor 2', city: 'Sampletown', state: 'IL', postalCode: '60000', country: 'United States' })).toEqual(['1 Example Way', 'Floor 2', 'Sampletown, IL 60000', 'United States']);
    expect(formatAddress({ state: 'IL' })).toBe('IL');
    expect(formatMulti('A;B; C')).toBe('A; B; C');
    expect(webHref('www.example.com')).toBe('https://www.example.com/');
    // eslint-disable-next-line no-script-url
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', '']) expect(webHref(bad)).toBeNull();
    expect(isEmail('a.b@example.com')).toBe(true);
    for (const bad of ['a@b', 'a b@example.com', '@example.com', 'a@example.com, b@example.com']) expect(isEmail(bad)).toBe(false);
    expect(initials('Avery J Example')).toBe('AE');
    expect(['Leads', 'E-mail Messages', 'TEST Bikes', 'VIP Orders', '4x4 Tyres', 'McKay Visits'].map(inSentence)).toEqual(['leads', 'e-mail messages', 'TEST bikes', 'VIP orders', '4x4 tyres', 'McKay visits']);
  });
});
