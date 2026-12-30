import { useMemo } from 'react';
import { useFormCrm } from '../api/context';

export interface AddRequest { readonly object: string; readonly ids: readonly string[]; readonly status: string; readonly overwrite: boolean }
export interface AddResult { readonly added: number; readonly already: number; readonly changed: number; readonly refused: readonly { readonly id: string; readonly message: string }[] }

export interface CampaignCalls {
  readonly add: (campaignId: string, request: AddRequest) => Promise<AddResult>;
  readonly setStatus: (campaignId: string, memberIds: readonly string[], status: string) => Promise<{ readonly changed: number }>;
  readonly remove: (campaignId: string, memberIds: readonly string[]) => Promise<{ readonly removed: number }>;
}
export function useCampaignCalls(): CampaignCalls {
  const { send } = useFormCrm();
  return useMemo(() => {
    const post = async <T,>(id: string, end: string, body: unknown): Promise<T> => (await send({ method: 'POST', path: `/campaigns/${encodeURIComponent(id)}/members${end}`, body })).data as T;
    return {
      add: (id, request) => post(id, '', request),
      setStatus: (id, memberIds, status) => post(id, '/status', { memberIds, status }),
      remove: (id, memberIds) => post(id, '/remove', { memberIds }),
    };
  }, [send]);
}
