import type { FieldValue, JsonObject, RecordValues } from '../../src/contracts.js';

/**
 * Every function of the formula engine on four made-up leads. The results were worked out by
 * hand. Never fill in a result from what our engine returns.
 */

/** The clock of the test: December 21, 2026, 10:30:15 PM Central, when it is already December 22 in UTC. */
export const CLOCK = new Date('2026-12-22T04:30:15.000Z');

/** The fields the made-up CRM's Lead does not have yet. */
export const EXTRA_FIELDS: Readonly<Record<string, JsonObject>> = {
  Change__c: { type: 'Number', precision: 10, scale: 2 },
  Ratio__c: { type: 'Number', precision: 10, scale: 4 },
  Latitude__c: { type: 'Number', precision: 9, scale: 6 },
  Longitude__c: { type: 'Number', precision: 9, scale: 6 },
  Opens_At__c: { type: 'Time' },
  Code__c: { type: 'Text', length: 20 },
  Old_Id__c: { type: 'Text', length: 18 },
};

export const LEADS: readonly RecordValues[] = [
  {
    LastName: 'Tester', Company: 'Lakeside Dental', City: 'fort WAYNE', Status: 'Contacted', Last_Result__c: 'Spoken to', Reasons__c: 'Faster Service;Lower Price',
    Deal_Size__c: 2_500_000, Fee__c: 1250.5, Attempts__c: 3, Change__c: 2.5, Ratio__c: 0.5, Latitude__c: 43.094722, Longitude__c: -75.275833,
    Retry_After__c: '2026-01-31', Visit_At__c: '2026-03-10T03:30:00.000Z', Opens_At__c: '13:05:09.250Z', Code__c: '1200.50', Old_Id__c: '001A0000006Vm9r',
  },
  {
    LastName: 'Tester', Company: 'Maple & Oak, Inc.', City: 'St. Joseph', Status: 'Won', Reasons__c: 'Late Delivery',
    Deal_Size__c: 100, Fee__c: 100, Attempts__c: 0, Change__c: -2.5, Ratio__c: -1, Latitude__c: 37.7899, Longitude__c: -122.3969,
    Retry_After__c: '2024-02-29', Visit_At__c: '2026-07-01T05:00:00.000Z', Opens_At__c: '00:00:00.000Z', Code__c: '-1.5e3', Old_Id__c: 'a0B1c2D3e4F5g6H',
  },
  {
    LastName: 'Tester', Company: "Pike's <Tool> Shop", City: 'AKRON', Status: 'New', Last_Result__c: 'Not there / left word', Reasons__c: 'Faster Service;Late Delivery;Other',
    Deal_Size__c: 1000, Fee__c: 0, Attempts__c: 5, Change__c: 7.25, Ratio__c: 1, Latitude__c: 0, Longitude__c: 0,
    Retry_After__c: '2027-01-03', Visit_At__c: '2027-01-01T05:59:59.000Z', Opens_At__c: '23:59:59.999Z', Code__c: 'A-17', Old_Id__c: 'ABCDEFGHIJKLMNO',
  },
  // Mostly blank: only what a lead must have. Its Status is the default, New.
  { LastName: 'Tester', Company: 'Nearly Blank LLC', Attempts__c: null },
];

type Four<T> = readonly [T, T, T, T];

/** The functions it proves, the field's type (and decimals), the formula, the four leads' results, and how a result that needs thought was found. */
export type FieldCase = readonly [proves: string, type: string, formula: string, results: Four<FieldValue>, why?: string];

/** The page shows #Error!; the record then holds no value. */
const ERROR = null;

export const FIELD_CASES: readonly FieldCase[] = [
  // ---- Math ---------------------------------------------------------------------------------------------------------
  ['ABS', 'Number 2', 'ABS(Change__c)', [2.5, 2.5, 7.25, null]],
  ['CEILING', 'Number 0', 'CEILING(Change__c)', [3, -3, 8, null], 'away from zero'],
  ['FLOOR', 'Number 0', 'FLOOR(Change__c)', [2, -2, 7, null], 'toward zero'],
  ['MCEILING', 'Number 0', 'MCEILING(Change__c)', [3, -2, 8, null], 'up, also below zero'],
  ['MFLOOR', 'Number 0', 'MFLOOR(Change__c)', [2, -3, 7, null], 'down, also below zero'],
  ['ROUND', 'Number 0', 'ROUND(Change__c, 0)', [3, -3, 7, null], 'a half goes away from zero'],
  ['ROUND', 'Number 1', 'ROUND(Change__c, 1)', [2.5, -2.5, 7.3, null]],
  ['ROUND', 'Currency 2', 'ROUND(Fee__c, -2)', [1300, 100, 0, null], '-2 digits: whole hundreds'],
  ['TRUNC', 'Number 1', 'TRUNC(Change__c * 1.5, 1)', [3.7, -3.7, 10.8, null], '3.75, -3.75 and 10.875, cut off'],
  ['MOD', 'Number 2', 'MOD(Change__c, 2)', [0.5, -0.5, 1.25, null], 'the sign of the number that is divided'],
  ['MOD', 'Number 0', 'MOD(10, Attempts__c)', [1, ERROR, 0, null], 'the second divides by 0'],
  ['MAX', 'Number 2', 'MAX(Change__c, Ratio__c)', [2.5, -1, 7.25, null]],
  ['MAX', 'Number 2 blank=0', 'MAX(Change__c, -4)', [2.5, -2.5, 7.25, 0], 'the blank counts as 0'],
  ['MIN', 'Number 2', 'MIN(Change__c, Ratio__c)', [0.5, -2.5, 1, null]],
  ['MIN', 'Number 2', 'MIN(Attempts__c, 4)', [3, 0, 4, null], 'one blank makes the result blank'],
  ['MIN', 'Percent 2', 'MIN(Fee__c / Deal_Size__c, 1)', [0.05, 100, 0, null], '0.0005002 is 0.05002 percent, kept with 2 decimals'],
  ['POWER', 'Number 3', 'POWER(Change__c, 3)', [15.625, -15.625, 381.078, null], '7.25 x 7.25 x 7.25 = 381.078125'],
  ['SQRT', 'Number 4', 'SQRT(Change__c * 10)', [5, ERROR, 8.5147, null], 'no root of -25'],
  ['EXP', 'Number 4', 'EXP(Ratio__c)', [1.6487, 0.3679, 2.7183, null]],
  ['LN', 'Number 4', 'LN(Deal_Size__c)', [14.7318, 4.6052, 6.9078, null]],
  ['LOG', 'Number 4', 'LOG(Fee__c)', [3.0971, 2, ERROR, null], 'no logarithm of 0'],
  ['PI', 'Number 10', 'PI()', [3.1415926536, 3.1415926536, 3.1415926536, 3.1415926536]],
  ['SIN', 'Number 6', 'SIN(Ratio__c)', [0.479426, -0.841471, 0.841471, null], 'radians'],
  ['COS', 'Number 6', 'COS(Ratio__c)', [0.877583, 0.540302, 0.540302, null]],
  ['TAN', 'Number 6', 'TAN(Ratio__c)', [0.546302, -1.557408, 1.557408, null]],
  ['ASIN', 'Number 6', 'ASIN(Ratio__c)', [0.523599, -1.570796, 1.570796, null], 'a sixth of pi, minus and plus half of pi'],
  ['ACOS', 'Number 6', 'ACOS(Ratio__c)', [1.047198, 3.141593, 0, null], 'a third of pi, pi, 0'],
  ['ACOS', 'Number 6', 'ACOS(Attempts__c)', [null, 1.570796, null, null], 'blank outside -1 to 1'],
  ['ATAN', 'Number 6', 'ATAN(Ratio__c)', [0.463648, -0.785398, 0.785398, null], 'the last two: a quarter of pi'],
  ['ATAN2', 'Number 6', 'ATAN2(Change__c, Ratio__c)', [1.373401, -1.951303, 1.43373, null], 'the second is left of and below 0: atan(2.5) - pi'],
  ['DISTANCE GEOLOCATION', 'Number 4', 'DISTANCE(GEOLOCATION(Latitude__c, Longitude__c), GEOLOCATION(33.37088, -122.61715), "mi")', [2618.9135, 305.5756, 8066.8974, null], "four places far apart"],
  ['DISTANCE GEOLOCATION', 'Number 0', 'DISTANCE(GEOLOCATION(Latitude__c, Longitude__c), GEOLOCATION(33.37088, -122.61715), "km")', [4215, 492, 12982, null], 'the miles x 1.609344'],
  ['DISTANCE GEOLOCATION', 'Number 0', 'DISTANCE(GEOLOCATION(Latitude__c * 3, Longitude__c), GEOLOCATION(0, 0), "mi")', [ERROR, ERROR, 0, null], 'there is no latitude of 129 or 113'],
  ['PICKLISTCOUNT','Number 0', 'PICKLISTCOUNT(Reasons__c)', [2, 1, 3, 0], '"the number of selected values": none is 0'],

  // ---- Logical ------------------------------------------------------------------------------------------------------
  ['AND', 'Checkbox', 'AND(Attempts__c > 2, Fee__c > 0)', [true, false, false, false], 'a comparison with a blank is not true'],
  ['OR', 'Checkbox', 'OR(Attempts__c > 4, Fee__c > 1000)', [true, false, true, false]],
  ['NOT', 'Checkbox', 'NOT(CONTAINS(Company, "Dental"))', [false, true, true, true]],
  ['IF', 'Text', 'IF(Fee__c > 1000, "High", "Low")', ['High', 'Low', 'Low', 'Low'], 'a blank fee is not over 1000'],
  ['CASE', 'Text', 'CASE(Status, "New", "To call", "Won", "Client", "Other")', ['Other', 'Client', 'To call', 'To call']],
  ['CASE', 'Number 0', 'CASE(Attempts__c, 0, 10, 3, 20, 30)', [20, 10, 30, 30], 'a blank is not 0: the last argument'],
  ['BLANKVALUE', 'Text', 'BLANKVALUE(City, "Unknown")', ['fort WAYNE', 'St. Joseph', 'AKRON', 'Unknown']],
  ['BLANKVALUE', 'Currency 2', 'BLANKVALUE(Fee__c, 99)', [1250.5, 100, 0, 99], '0 is a value'],
  ['BLANKVALUE', 'Currency 2 blank=0', 'BLANKVALUE(Fee__c, 99)', [1250.5, 100, 0, 0], "a blank is already 0 here"],
  ['NULLVALUE', 'Currency 2', 'NULLVALUE(Fee__c, 5)', [1250.5, 100, 0, 5]],
  ['NULLVALUE', 'Text', 'NULLVALUE(City, "Unknown")', ['fort WAYNE', 'St. Joseph', 'AKRON', null], 'text is never null, so it stays blank'],
  ['ISBLANK', 'Checkbox', 'ISBLANK(City)', [false, false, false, true]],
  ['ISBLANK', 'Checkbox blank=0', 'ISBLANK(Fee__c)', [false, false, false, false], "a blank is already 0 here"],
  ['ISNULL', 'Checkbox', 'ISNULL(Retry_After__c)', [false, false, false, true]],
  ['ISNULL', 'Checkbox', 'ISNULL(City)', [false, false, false, false], 'text is never null'],
  ['ISNUMBER', 'Checkbox', 'ISNUMBER(Code__c)', [true, true, false, false], '1200.50, -1.5e3, A-17, blank'],

  // ---- Date & Time --------------------------------------------------------------------------------------------------
  ['ADDMONTHS', 'Date', 'ADDMONTHS(Retry_After__c, 1)', ['2026-02-28', '2024-03-31', '2027-02-03', null], 'the last day of a month stays the last day'],
  ['ADDMONTHS', 'Date', 'ADDMONTHS(Retry_After__c, -12)', ['2025-01-31', '2023-02-28', '2026-01-03', null]],
  ['DATE', 'Date', 'DATE(YEAR(Retry_After__c) + 1, MONTH(Retry_After__c), DAY(Retry_After__c))', ['2027-01-31', ERROR, '2028-01-03', null], 'there is no February 29, 2025'],
  ['YEAR', 'Number 0', 'YEAR(Retry_After__c)', [2026, 2024, 2027, null]],
  ['MONTH', 'Number 0', 'MONTH(Retry_After__c)', [1, 2, 1, null]],
  ['DAY', 'Number 0', 'DAY(Retry_After__c)', [31, 29, 3, null]],
  ['DAYOFYEAR', 'Number 0', 'DAYOFYEAR(Retry_After__c)', [31, 60, 3, null]],
  ['WEEKDAY', 'Number 0', 'WEEKDAY(Retry_After__c)', [7, 5, 1, null], 'Saturday, Thursday, Sunday; Sunday is 1'],
  ['ISOWEEK', 'Number 0', 'ISOWEEK(Retry_After__c)', [5, 9, 53, null], 'January 3, 2027 is the Sunday of the last week of 2026'],
  ['ISOYEAR', 'Number 0', 'ISOYEAR(Retry_After__c)', [2026, 2024, 2026, null]],
  ['DATEVALUE', 'Date', 'DATEVALUE(Visit_At__c)', ['2026-03-09', '2026-07-01', '2026-12-31', null], 'the day in Chicago: 10:30 PM, midnight exactly, one second before midnight'],
  ['DATETIMEVALUE', 'DateTime', 'DATETIMEVALUE(Retry_After__c)', ['2026-01-31T00:00:00.000Z', '2024-02-29T00:00:00.000Z', '2027-01-03T00:00:00.000Z', null], 'midnight in UTC'],
  ['TIMEVALUE', 'Time', 'TIMEVALUE(Visit_At__c)', ['03:30:00.000Z', '05:00:00.000Z', '05:59:59.000Z', null], 'the time in UTC, not in Chicago'],
  ['HOUR', 'Number 0', 'HOUR(Opens_At__c)', [13, 0, 23, null]],
  ['MINUTE', 'Number 0', 'MINUTE(Opens_At__c)', [5, 0, 59, null]],
  ['SECOND', 'Number 0', 'SECOND(Opens_At__c)', [9, 0, 59, null]],
  ['MILLISECOND', 'Number 0', 'MILLISECOND(Opens_At__c)', [250, 0, 999, null]],
  ['NOW', 'DateTime', 'NOW()', ['2026-12-22T04:30:15.000Z', '2026-12-22T04:30:15.000Z', '2026-12-22T04:30:15.000Z', '2026-12-22T04:30:15.000Z']],
  ['TIMENOW', 'Time', 'TIMENOW()', ['04:30:15.000Z', '04:30:15.000Z', '04:30:15.000Z', '04:30:15.000Z'], 'in UTC'],
  ['TODAY', 'Date', 'TODAY()', ['2026-12-21', '2026-12-21', '2026-12-21', '2026-12-21'], 'still December 21 in Chicago'],
  ['TODAY', 'Number 0', 'TODAY() - Retry_After__c', [324, 1026, -13, null], '355 - 31; 306 + 365 + 355; 13 days ahead'],
  ['UNIXTIMESTAMP', 'Number 0', 'UNIXTIMESTAMP(Visit_At__c)', [1773113400, 1782882000, 1798783199, null], '20522, 20635 and 20819 days x 86400, plus the seconds of the day'],
  ['UNIXTIMESTAMP', 'Number 0', 'UNIXTIMESTAMP(Opens_At__c)', [47109, 0, 86399, null], 'whole seconds since midnight'],
  ['FROMUNIXTIME', 'DateTime', 'FROMUNIXTIME(Attempts__c * 86400)', ['1970-01-04T00:00:00.000Z', '1970-01-01T00:00:00.000Z', '1970-01-06T00:00:00.000Z', null], '3, 0 and 5 days after January 1, 1970'],
  ['FORMATDURATION', 'Text', 'FORMATDURATION(Fee__c)', ['00:20:50', '00:01:40', '00:00:00', null], 'half a second is left out'],
  ['FORMATDURATION', 'Text', 'FORMATDURATION(Deal_Size__c, TRUE)', ['28:22:26:40', '0:00:01:40', '0:00:16:40', null], 'days in front'],
  ['FORMATDURATION', 'Text', 'FORMATDURATION(Visit_At__c, DATETIMEVALUE(DATE(2026, 7, 1)))', ['112:20:30:00', '0:05:00:00', '184:05:59:59', null], 'two date/times: days in front, never a minus'],
  ['FORMATDURATION', 'Text', 'FORMATDURATION(Opens_At__c, TIMEVALUE("12:00:00.000"))', ['01:05:09', '12:00:00', '11:59:59', null], 'two times: no days'],

  // ---- Text ---------------------------------------------------------------------------------------------------------
  ['ASCII', 'Number 0', 'ASCII(City)', [102, 83, 65, null], 'f, S, A'],
  ['CHR', 'Text', 'CHR(Attempts__c + 64)', ['C', '@', 'E', null], '67, 64, 69'],
  ['BEGINS', 'Checkbox', 'BEGINS(City, "St.")', [false, true, false, false]],
  ['CONTAINS', 'Checkbox', 'CONTAINS(City, "o")', [true, true, false, false], 'capitals count: AKRON has no small o'],
  ['FIND', 'Number 0', 'FIND("o", City)', [2, 6, 0, 0], '0 when it is not there'],
  ['FIND', 'Number 0', 'FIND("e", Company, 5)', [8, 5, 0, 0], 'from the 5th character: LakesidE, MaplE; Nearly has its e before that'],
  ['LEFT', 'Text', 'LEFT(City, 3)', ['for', 'St.', 'AKR', null]],
  ['RIGHT', 'Text', 'RIGHT(City, 3)', ['YNE', 'eph', 'RON', null]],
  ['MID', 'Text', 'MID(City, 3, 4)', ['rt W', '. Jo', 'RON', null]],
  ['LEN', 'Number 0', 'LEN(City)', [10, 10, 5, 0]],
  ['LOWER', 'Text', 'LOWER(City)', ['fort wayne', 'st. joseph', 'akron', null]],
  ['UPPER', 'Text', 'UPPER(City)', ['FORT WAYNE', 'ST. JOSEPH', 'AKRON', null]],
  ['INITCAP', 'Text', 'INITCAP(City)', ['Fort Wayne', 'St. Joseph', 'Akron', null]],
  ['REVERSE', 'Text', 'REVERSE(City)', ['ENYAW trof', 'hpesoJ .tS', 'NORKA', null]],
  ['LPAD', 'Text', 'LPAD(City, 8, "*")', ['fort WAY', 'St. Jose', '***AKRON', null], 'longer text is cut to the length'],
  ['RPAD', 'Text', 'RPAD(City, 8, "*")', ['fort WAY', 'St. Jose', 'AKRON***', null]],
  ['SUBSTITUTE', 'Text', 'SUBSTITUTE(City, "o", "0")', ['f0rt WAYNE', 'St. J0seph', 'AKRON', null], 'capitals count'],
  ['TRIM', 'Text', 'TRIM("  " & City & "  ")', ['fort WAYNE', 'St. Joseph', 'AKRON', null]],
  ['TEXT', 'Text', 'TEXT(Fee__c)', ['1250.5', '100', '0', null], 'no currency sign, commas or zeros at the end'],
  ['TEXT', 'Text', 'TEXT(Retry_After__c)', ['2026-01-31', '2024-02-29', '2027-01-03', null]],
  ['TEXT', 'Text', 'TEXT(Visit_At__c)', ['2026-03-10 03:30:00Z', '2026-07-01 05:00:00Z', '2027-01-01 05:59:59Z', null], 'in UTC, with a Z'],
  ['TEXT', 'Text', 'TEXT(Status)', ['Contacted', 'Won', 'New', 'New']],
  ['VALUE', 'Number 2', 'VALUE(Code__c)', [1200.5, -1500, ERROR, null], '"A-17" is not a number'],
  ['ISPICKVAL', 'Checkbox', 'ISPICKVAL(Status, "Won")', [false, true, false, false]],
  ['ISPICKVAL', 'Checkbox', 'ISPICKVAL(Last_Result__c, "")', [false, true, false, true], 'true when nothing is chosen'],
  ['INCLUDES', 'Checkbox', 'INCLUDES(Reasons__c, "Lower Price")', [true, false, false, false]],
  ['CASESAFEID', 'Text', 'CASESAFEID(Old_Id__c)', ['001A0000006Vm9rIAC', 'a0B1c2D3e4F5g6HECR', 'ABCDEFGHIJKLMNO555', null], 'a letter for the capitals in each 5 characters: 8, 0, 2; 4, 2, 17; 31, 31, 31 of A-Z0-5'],
  ['BR', 'Text', 'Company & BR() & City', ['Lakeside Dental<br>fort WAYNE', 'Maple &amp; Oak, Inc.<br>St. Joseph', 'Pike&#39;s &lt;Tool&gt; Shop<br>AKRON', 'Nearly Blank LLC<br>'], 'text of the record never becomes a tag'],
  ['HYPERLINK', 'Text', 'HYPERLINK("/lead/" & Code__c, Company)', [
    '<a href="/lead/1200.50" target="_blank">Lakeside Dental</a>', '<a href="/lead/-1.5e3" target="_blank">Maple &amp; Oak, Inc.</a>',
    '<a href="/lead/A-17" target="_blank">Pike&#39;s &lt;Tool&gt; Shop</a>', '<a href="/lead/" target="_blank">Nearly Blank LLC</a>'], 'without a target: a new tab'],
  ['IMAGE', 'Text', 'IMAGE("/flags/" & TEXT(Attempts__c) & ".png", Company, 12, 16)', [
    '<img src="/flags/3.png" alt="Lakeside Dental" style="height:12px; width:16px;" border="0"/>', '<img src="/flags/0.png" alt="Maple &amp; Oak, Inc." style="height:12px; width:16px;" border="0"/>',
    '<img src="/flags/5.png" alt="Pike&#39;s &lt;Tool&gt; Shop" style="height:12px; width:16px;" border="0"/>', '<img src="/flags/.png" alt="Nearly Blank LLC" style="height:12px; width:16px;" border="0"/>'], 'height first, then width'],
];

/** Functions that are allowed in validation rules but not in formula fields: which of the four leads the rule refuses. */
export type RuleCase = readonly [proves: string, formula: string, save: RecordValues | 'new', refused: Four<boolean>, why?: string];

export const RULE_CASES: readonly RuleCase[] = [
  ['ISNEW', 'ISNEW()', 'new', [true, true, true, true]],
  ['ISNEW', 'ISNEW()', { Code__c: 'X' }, [false, false, false, false]],
  ['ISCLONE', 'ISCLONE()', 'new', [false, false, false, false], 'made from nothing, not from another lead'],
  ['ISCHANGED', 'ISCHANGED(City)', { City: 'AKRON' }, [true, true, false, true], 'the third is in AKRON already'],
  ['ISCHANGED', 'ISCHANGED(City)', 'new', [false, false, false, false], 'a new record has nothing to change from'],
  ['PRIORVALUE', 'PRIORVALUE(Attempts__c) > Attempts__c', { Attempts__c: 4 }, [false, false, true, false], 'from 3, 0, 5 and blank to 4'],
  ['REGEX', 'REGEX(City, "[A-Z]+")', { Code__c: 'X' }, [false, false, true, false], 'the whole text must fit'],
];

/** Functions that are allowed in buttons and links only: the result for each lead's Company. */
export type ButtonCase = readonly [proves: string, formula: string, results: Four<FieldValue>, why?: string];

export const BUTTON_CASES: readonly ButtonCase[] = [
  ['HTMLENCODE', 'HTMLENCODE(Company)', ['Lakeside Dental', 'Maple &amp; Oak, Inc.', 'Pike&#39;s &lt;Tool&gt; Shop', 'Nearly Blank LLC']],
  ['JSENCODE', 'JSENCODE(Company)', ['Lakeside Dental', 'Maple & Oak, Inc.', "Pike\\'s \\u003CTool\\u003E Shop", 'Nearly Blank LLC']],
  ['JSINHTMLENCODE', 'JSINHTMLENCODE(Company)', ['Lakeside Dental', 'Maple &amp; Oak, Inc.', 'Pike\\&#39;s &lt;Tool&gt; Shop', 'Nearly Blank LLC'], 'JSENCODE of HTMLENCODE'],
  ['URLENCODE', 'URLENCODE(Company)', ['Lakeside+Dental', 'Maple+%26+Oak%2C+Inc.', 'Pike%27s+%3CTool%3E+Shop', 'Nearly+Blank+LLC'], 'a space is a plus'],
];
