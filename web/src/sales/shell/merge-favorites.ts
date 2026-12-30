import type { Favorite } from '../../../../packages/platform/src/api.js';

const same = (a: Favorite, b: Favorite): boolean => a.href === b.href;
/**
 * The favorites are saved as one list, and another window may have changed it since this one read it. `before` and `next`
 * are this window's list before and after the person's change, `now` is the server's: what the person did not touch stays
 * as the server has it.
 */
export function mergeFavorites(before: readonly Favorite[], next: readonly Favorite[], now: readonly Favorite[]): readonly Favorite[] {
  const own = next.flatMap((f) => {
    const old = before.find((b) => same(b, f));
    if (!old) return [f];
    const there = now.find((n) => same(n, f));
    if (!there) return [];
    return [old.label === f.label ? there : { ...there, label: f.label }];
  });
  return [...now.filter((n) => !before.some((b) => same(b, n)) && !own.some((f) => same(f, n))), ...own];
}
