/** The longest text position or length that functions look at; stored text is never longer. */
export const MAX_LENGTH = 1_000_000;

/** The longest text that replacing may make: as long as the longest text field. */
export const MAX_TEXT = 131_072;

/** Numbers this long can only come from a formula made to break things; PostgreSQL itself stops at 131,072 digits. */
export const MAX_DIGITS = 10_000;

/** Each step is a query inside the query. Hundreds of them, such as 1,900 divisions in a row, would hold the database up. */
export const MAX_STEPS = 200;

/** The limit for the text of a formula. */
export const MAX_FORMULA_LENGTH = 3_900;
