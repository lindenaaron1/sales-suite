/**
 * How one cell of a file is written before it is stored: the same for an import and a form. Each gives null for a cell it does not
 * recognise. The import then keeps the text, because its preview shows it to a person.
 */
export { isNoValue, withoutPointZero } from './numbers.js';
export { isForeignPhone, phoneCell, phoneE164Cell, phoneParts, type PhoneParts } from './phones.js';
export { CODE_OF_STATE, STATE_CODES, stateCell } from './states.js';
