import { describe, expect, it } from 'vitest';
import type { Favorite } from '../../../../packages/platform/src/api.js';
import { mergeFavorites } from '../shell/merge-favorites';

const star = (name: string, label = name): Favorite => ({ href: `/sales/${name}`, label }) as Favorite;
const names = (list: readonly Favorite[]): string[] => list.map((f) => f.label);

describe('favorites that are changed in two windows', () => {
  it('keeps the star of the other window', () => {
    expect(names(mergeFavorites([star('a')], [star('b'), star('a')], [star('c'), star('a')]))).toEqual(['c', 'b', 'a']);
  });
  it('takes away what was taken away in either window', () => {
    expect(names(mergeFavorites([star('a'), star('b')], [star('b')], [star('a'), star('b'), star('c')]))).toEqual(['c', 'b']);
    expect(names(mergeFavorites([star('a'), star('b')], [star('b'), star('a')], [star('a')]))).toEqual(['a']);
  });
  it('keeps a name that was changed in the other window, unless it was changed here too', () => {
    expect(names(mergeFavorites([star('a'), star('b')], [star('b'), star('a')], [star('a', 'Mine'), star('b')]))).toEqual(['b', 'Mine']);
    expect(names(mergeFavorites([star('a')], [star('a', 'Here')], [star('a', 'There')]))).toEqual(['Here']);
  });
});
