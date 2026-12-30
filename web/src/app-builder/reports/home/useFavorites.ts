import { useCallback } from 'react';
import { messageOf } from '../../../sales/api/client';
import { useChanges, useCrm, useLoad, useTellChanges } from '../../../sales/api/context';
import { useToast } from '../../../ui';

/** The person's favorites, shared with the star in Sales's header: both tell each other with the made-up object `Favorite`. */
export function useFavorites(): { readonly has: (href: string) => boolean; readonly toggle: (item: { readonly href: string; readonly label: string; readonly kind: string; readonly icon: string }) => void } {
  const crm = useCrm();
  const toast = useToast();
  const tell = useTellChanges();
  const { data, set, reload } = useLoad('favorites', () => crm.favorites());
  useChanges([{ object: 'Favorite', id: '*' }], reload);
  const toggle = useCallback((item: { readonly href: string; readonly label: string; readonly kind: string; readonly icon: string }) => {
    void (async () => {
      try {
        // Read again first: the list is saved as a whole, and the header may have changed it.
        const now = await crm.favorites();
        set(await crm.saveFavorites(now.some((f) => f.href === item.href) ? now.filter((f) => f.href !== item.href) : [{ id: crypto.randomUUID(), ...item }, ...now]));
        tell([{ object: 'Favorite', id: '*' }]);
      } catch (e) {
        toast({ variant: 'error', title: messageOf(e) });
      }
    })();
  }, [crm, set, tell, toast]);
  return { has: (href) => (data ?? []).some((f) => f.href === href), toggle };
}
