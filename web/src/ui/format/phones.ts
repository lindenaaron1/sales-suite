export interface PhoneParts {
  /** Ten digits, without the country code. */
  readonly digits: string;
  readonly extension: string | null;
}

const WRITTEN = /^(?:\+?1[\s./-]*)?\(?([2-9]\d{2})\)?[\s./-]*(\d{3})[\s./-]*(\d{4})(?:\s*(?:,|;|#|x|ext\.?|extension)\s*(\d{1,10}))?$/i;
/** The extension runs on: `+1555555010004`. */
const RUN_ON = /^\+1([2-9]\d{9})(\d{1,6})$/;

/** The parts of a US phone; null for a blank cell, a foreign number and anything else. */
export function phoneParts(cell: string | null | undefined): PhoneParts | null {
  // Spreadsheets keep an apostrophe before a text that starts with "+", and turn a number into "5555550100.0".
  const text = (cell ?? '').trim().replace(/^'/, '').trim().replace(/^(\d+)\.0+$/, '$1');
  const [, area, exchange, line, extension] = WRITTEN.exec(text) ?? [];
  if (area) return { digits: `${area}${exchange}${line}`, extension: extension ?? null };
  const [, digits, runOn] = RUN_ON.exec(text) ?? [];
  return digits ? { digits, extension: runOn ?? null } : null;
}
