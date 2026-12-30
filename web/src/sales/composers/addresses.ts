import { isEmail } from '../../ui';

/** "a@example.com; b@example.com" -> the addresses, and the first one that is not an address. */
export function addressesIn(text: string): { readonly all: readonly string[]; readonly wrong: string | null } {
  const all = text.split(/[,;\s]+/).filter(Boolean);
  return { all, wrong: all.find((a) => !isEmail(a)) ?? null };
}
