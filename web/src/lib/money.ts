// The currency a person chose in Settings, for the sums a page writes itself. Those in an answer of the server have its sign already.
import { chooseCurrency } from '../../../packages/platform/src/money';
import { currencySign, formatCurrency, formatShort } from '../ui';

/** The setting of the person it is kept as. */
export const CURRENCY = 'currency';
export const USUAL_CURRENCY = 'USD';
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'ILS', 'INR', 'JPY', 'CNY', 'KRW', 'SGD', 'HKD', 'MXN', 'BRL', 'ZAR'] as const;

let code: string = USUAL_CURRENCY;

/** Reads the choice from the first answer of the server, and holds it for every sum on the page. */
export function useCurrency(session: { readonly settings?: Readonly<Record<string, unknown>> | undefined } | null): string {
  const chosen = session?.settings?.[CURRENCY];
  code = CURRENCIES.find((c) => c === chosen) ?? USUAL_CURRENCY;
  // The parts of the program that also run in the browser.
  chooseCurrency(code);
  return code;
}

/** For a list of currencies: "CHF", "€". */
export const signOf = (currency: string): string => currencySign(currency).trim();
export const moneySign = (): string => currencySign(code);
export const money = (value: number, scale = 2): string => formatCurrency(value, scale, code);
export const shortMoney = (value: number): string => formatShort(value, moneySign());
