/** Nothing, `0`, and the `0.0` that a spreadsheet makes of it: all mean "none" for a phone number. */
export function isNoValue(cell: string | null | undefined): boolean {
  return /^(?:0(?:\.0*)?)?$/.test((cell ?? '').trim());
}

/** Programs that keep numbers with a fraction write 5550100 as 5550100.0. */
export const withoutPointZero = (text: string): string => text.trim().replace(/^(\d+)\.0+$/, '$1');
