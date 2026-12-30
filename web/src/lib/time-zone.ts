import type { Transport } from '../sales/api/client';

export const computerZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

let told = false;
/** Tells the server the time zone of this computer, once for each time the page is opened. It counts only until the person chose one in Settings. True: the server's clock is another one now. */
export async function tellZone(send: Transport, now: string): Promise<boolean> {
  const here = computerZone();
  if (told || !here || here === now) return false;
  told = true;
  try {
    const { data } = await send({ method: 'PUT', path: '/time-zone', body: { timeZone: here, chosen: false } });
    return (data as { readonly timeZone?: string } | null)?.timeZone === here;
  } catch {
    return false;
  }
}

/** Every time zone this browser knows, and the one in use. */
export function zones(now: string): readonly string[] {
  const known = Intl.supportedValuesOf('timeZone');
  return [...new Set([...known, 'UTC', now])].sort((a, b) => a.localeCompare(b));
}
