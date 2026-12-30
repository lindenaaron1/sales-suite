import type { FunctionCategory } from './spec.js';

export interface FunctionInfo {
  readonly name: string;
  readonly category: FunctionCategory;
  /** What Insert Function puts into the editor. */
  readonly syntax: string;
  readonly help: string;
}

type Entry = readonly [syntax: string, help: string];

const DATE_TIME: readonly Entry[] = [
  ['ADDMONTHS(date,num)', 'Moves a date by a number of months. The last day of a month stays the last day.'],
  ['DATE(year,month,day)', 'Makes a date from a year, a month and a day.'],
  ['DATEVALUE(expression)', 'Turns a date/time, or text such as "2026-03-15", into a date.'],
  ['DATETIMEVALUE(expression)', 'Turns a date, or text such as "2026-03-15 17:30:00", into a date/time (UTC).'],
  ['DAY(date)', 'The day of the month, 1 to 31.'],
  ['DAYOFYEAR(date)', 'The day of the year, 1 to 366.'],
  ['FORMATDURATION(value[, value or includeDays])', 'Writes seconds, or the time between two times or date/times, as HH:MM:SS, with days in front where they count.'],
  ['FROMUNIXTIME(number)', 'Turns seconds since January 1, 1970 (UTC) into a date/time.'],
  ['HOUR(time)', 'The hour of a time, 0 to 23.'],
  ['ISOWEEK(date)', 'The week of the year, 1 to 53, where weeks start on Monday.'],
  ['ISOYEAR(date)', 'The year that the date\'s Monday-to-Sunday week belongs to.'],
  ['MILLISECOND(time)', 'The thousandths of a second of a time, 0 to 999.'],
  ['MINUTE(time)', 'The minute of a time, 0 to 59.'],
  ['MONTH(date)', 'The month, 1 (January) to 12 (December).'],
  ['NOW()', 'The date and time right now.'],
  ['SECOND(time)', 'The second of a time, 0 to 59.'],
  ['TIMENOW()', 'The time right now (UTC), without a date.'],
  ['TIMEVALUE(expression)', 'Takes the time (UTC) out of a date/time, or reads text such as "17:30:00.000".'],
  ['TODAY()', 'Today\'s date in your time zone.'],
  ['UNIXTIMESTAMP(date/time)', 'Seconds since January 1, 1970 (UTC); for a time, seconds since midnight.'],
  ['WEEKDAY(date)', 'The day of the week, 1 (Sunday) to 7 (Saturday).'],
  ['YEAR(date)', 'The year, as a four-digit number.'],
];

const LOGICAL: readonly Entry[] = [
  ['AND(logical1,logical2,...)', 'True when every condition is true.'],
  ['BLANKVALUE(expression, substitute_expression)', 'The value, or the substitute when the value is blank.'],
  ['CASE(expression, value1, result1, value2, result2,...,else_result)', 'Compares an expression with each value and gives the result of the first match, or the last argument when nothing matches.'],
  ['IF(logical_test, value_if_true, value_if_false)', 'One value when the condition is true, another when it is not.'],
  ['ISBLANK(expression)', 'True when there is no value.'],
  ['ISCLONE()', 'True when the record is being made as a copy of another one.'],
  ['ISNEW()', 'True when the record is being created, false when it is being changed.'],
  ['ISNULL(expression)', 'True when a number or date has no value. Text is never null: use ISBLANK for text.'],
  ['ISNUMBER(text)', 'True when the text can be read as a number.'],
  ['NOT(logical)', 'Turns true into false and false into true.'],
  ['NULLVALUE(expression, substitute_expression)', 'The value, or the substitute when a number or date has none. For text use BLANKVALUE.'],
  ['OR(logical1,logical2,...)', 'True when at least one condition is true.'],
  ['PRIORVALUE(field)', 'The value the field had before this save.'],
];

const MATH: readonly Entry[] = [
  ['ABS(number)', 'The number without its sign.'],
  ['ACOS(number)', 'The angle, in radians, that has this cosine.'],
  ['ASIN(number)', 'The angle, in radians, that has this sine.'],
  ['ATAN(number)', 'The angle, in radians, that has this tangent.'],
  ['ATAN2(y,x)', 'The angle, in radians, of the point (x, y).'],
  ['CEILING(number)', 'Rounds up to a whole number, away from zero.'],
  ['COS(number)', 'The cosine of an angle in radians.'],
  ['DISTANCE(mylocation1,mylocation2,\'unit\')', 'The distance between two locations in miles (\'mi\') or kilometers (\'km\').'],
  ['EXP(number)', 'e raised to a power.'],
  ['FLOOR(number)', 'Rounds down to a whole number, toward zero.'],
  ['GEOLOCATION(latitude,longitude)', 'A location from a latitude and a longitude, for DISTANCE.'],
  ['LN(number)', 'The natural logarithm.'],
  ['LOG(number)', 'The logarithm with base 10.'],
  ['MAX(number,number,...)', 'The largest of the numbers.'],
  ['MCEILING(number)', 'Rounds up to a whole number; negative numbers go toward zero.'],
  ['MFLOOR(number)', 'Rounds down to a whole number; negative numbers go away from zero.'],
  ['MIN(number,number,...)', 'The smallest of the numbers.'],
  ['MOD(number,divisor)', 'What is left after a division.'],
  ['PI()', 'The number pi.'],
  ['PICKLISTCOUNT(multiselect_picklist_field)', 'How many values are chosen in a multi-select picklist.'],
  ['POWER(number,exponent)', 'A number raised to a whole power. POWER(1.05,2) is the same as 1.05 ^ 2, but ^ is worked out after * and /: 100*1.05^2 is 105^2. With POWER, or with 100*(1.05^2), the power comes first.'],
  ['ROUND(number,num_digits)', 'Rounds to a number of decimal places; a half goes away from zero.'],
  ['SIN(number)', 'The sine of an angle in radians.'],
  ['SQRT(number)', 'The positive square root.'],
  ['TAN(number)', 'The tangent of an angle in radians.'],
  ['TRUNC(number,num_digits)', 'Cuts a number off after a number of decimal places.'],
];

const TEXT: readonly Entry[] = [
  ['ASCII(text)', 'The code of the first character.'],
  ['BEGINS(text, compare_text)', 'True when the text starts with the other text.'],
  ['BR()', 'A line break.'],
  ['CASESAFEID(id)', 'Turns a 15-character record ID into the 18-character form that is safe where capitals do not count.'],
  ['CHR(number)', 'The character with this code.'],
  ['CONTAINS(text, compare_text)', 'True when the text holds the other text. Capitals count.'],
  ['FIND(search_text, text [, start_num])', 'Where the search text first appears, counted from 1, or 0.'],
  ['HTMLENCODE(text)', 'Makes text safe to show in a web page.'],
  ['HYPERLINK(url, friendly_name [,target])', 'A link with the given address and text.'],
  ['IMAGE(image_url, alternate_text [,height, width])', 'A picture, with text for when it cannot be shown.'],
  ['INCLUDES(multiselect_picklist_field, text_literal)', 'True when a multi-select picklist holds the value.'],
  ['INITCAP(text)', 'Writes each word with one capital first and the rest small.'],
  ['ISPICKVAL(picklist_field, text_literal)', 'True when a picklist has the value.'],
  ['JSENCODE(text)', 'Makes text safe inside a script.'],
  ['JSINHTMLENCODE(text)', 'Makes text safe inside a script that sits in a web page.'],
  ['LEFT(text, num_chars)', 'The first characters of the text.'],
  ['LEN(text)', 'How many characters the text has.'],
  ['LOWER(text [, locale])', 'The text in small letters.'],
  ['LPAD(text, padded_length [, pad_string])', 'Fills the text up on the left to a length, or cuts it to that length.'],
  ['MID(text, start_num, num_chars)', 'Characters from the middle of the text.'],
  ['REVERSE(text)', 'The text backward.'],
  ['RIGHT(text, num_chars)', 'The last characters of the text.'],
  ['RPAD(text, padded_length [, pad_string])', 'Fills the text up on the right to a length, or cuts it to that length.'],
  ['SUBSTITUTE(text, old_text, new_text)', 'Replaces every place where the old text appears.'],
  ['TEXT(value)', 'A number, date, date/time or picklist value as text.'],
  ['TRIM(text)', 'Takes the spaces off both ends.'],
  ['UPPER(text [, locale])', 'The text in capitals.'],
  ['URLENCODE(text)', 'Makes text safe inside a web address.'],
  ['VALUE(text)', 'Reads text as a number.'],
];

const ADVANCED: readonly Entry[] = [
  ['ISCHANGED(field)', 'True when this save changes the field.'],
  ['REGEX(text, regex_text)', 'True when the whole text fits a pattern.'],
];

function section(category: FunctionCategory, entries: readonly Entry[]): FunctionInfo[] {
  return entries.map(([syntax, help]) => ({ name: syntax.slice(0, syntax.indexOf('(')), category, syntax, help }));
}

/** The Insert Function list, in its groups. */
export const FUNCTION_CATALOG: readonly FunctionInfo[] = [
  ...section('Date & Time', DATE_TIME),
  ...section('Logical', LOGICAL),
  ...section('Math', MATH),
  ...section('Text', TEXT),
  ...section('Advanced', ADVANCED),
];
