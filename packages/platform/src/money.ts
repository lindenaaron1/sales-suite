/** The currency of the person, as the sign in front of every sum the program writes. One program serves one person, so there is one. */
const USUAL = '$';
let sign = USUAL;
let cents = 2;

export const moneySign = (): string => sign;

/** The decimal places of a sum. A currency without cents, such as the yen, gets none, unless the sum has some. */
export const moneyPlaces = (sum: number, places: number): number => (cents === 0 && Number.isInteger(Number(sum.toFixed(places))) ? 0 : places);

/** `EUR`. Anything that is no currency goes back to the dollar. */
export function chooseCurrency(code: unknown): void {
  const format = new Intl.NumberFormat('en-US', { style: 'currency', currency: typeof code === 'string' && /^[A-Z]{3}$/.test(code) ? code : 'USD' });
  const found = format.formatToParts(0).find((p) => p.type === 'currency')?.value ?? USUAL;
  // A sign of letters stands apart from the number: "CHF 5.00".
  sign = /[A-Za-z]$/.test(found) ? `${found}\u00a0` : found;
  cents = format.resolvedOptions().maximumFractionDigits ?? 2;
}
