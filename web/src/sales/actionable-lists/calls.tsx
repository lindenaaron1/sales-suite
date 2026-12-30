import { useCallback, type ReactNode } from 'react';
import type { ObjectDef } from '../../../../packages/platform/src/contracts.js';
import { inSentence } from '../../ui/format';
import { useFormCrm, useTellChanges } from '../api/context';

export interface AddedToList { readonly added: number; readonly already: number }

export function useAddToList(): (listId: string, ids: readonly string[]) => Promise<AddedToList> {
  const { send } = useFormCrm();
  const tell = useTellChanges();
  return useCallback(async (listId, ids) => {
    const result = (await send({ method: 'POST', path: `/actionable-lists/${encodeURIComponent(listId)}/members`, body: { ids } })).data as AddedToList;
    tell([{ object: 'ActionableListMember', id: '*' }, { object: 'ActionableList', id: listId }]);
    return result;
  }, [send, tell]);
}

/** "2 leads were added to Spring calls." */
export function listWords({ added, already }: AddedToList, def: Pick<ObjectDef, 'label' | 'labelPlural'>, list: ReactNode): { readonly variant: 'success' | 'info'; readonly title: ReactNode; readonly message?: string } {
  const was = (n: number): string => (n === 1 ? `1 ${inSentence(def.label)} was` : `${n || 'No'} ${inSentence(def.labelPlural)} were`);
  return { variant: added ? 'success' : 'info', title: <>{was(added)} added to {list}.</>, ...(already && { message: `${was(already)} in the list already.` }) };
}
