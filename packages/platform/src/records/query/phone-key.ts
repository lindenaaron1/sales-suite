/** What phones are typed with besides digits. */
const MARKS = "E'()-. +/''\\t\\u00A0'";

/**
 * SQL for the ten digits of a US phone however it was typed, without the country code and the extension, so that people can
 * be found by a number. A foreign phone can give the digits of a US one: the caller has to read the phone itself as well.
 * The index of `schema/indexes.ts` has the same expression.
 */
export const phoneKeySql = (sql: string): string => `substr(ltrim(translate(${sql}, ${MARKS}, ''), '1'), 1, 10)`;
