import { useState, type ReactNode } from 'react';
import { ConfirmModal } from '../../ui';
import { lossFrom, type Confirmed } from '../api/client';

export const LOSS_IS_FINAL = 'Restoring the earlier version under History brings back the field as it was, but not values that were lost.';

/** Runs a request. When the server says that values would be lost, it asks, and sends the request again or gives back null. */
export type Guard = <T>(work: (confirmed: Confirmed) => Promise<T>) => Promise<T | null>;

interface Asked {
  readonly loss: string;
  readonly answer: (yes: boolean) => void;
}

/** "Some values will be lost". `anyway` is the word on the button that goes on. */
export function useNeeds(anyway: string): { readonly guard: Guard; readonly question: ReactNode } {
  const [asked, setAsked] = useState<Asked | null>(null);
  const guard: Guard = async (work) => {
    try {
      return await work({});
    } catch (e) {
      const loss = lossFrom(e);
      if (!loss) throw e;
      const yes = await new Promise<boolean>((answer) => setAsked({ loss, answer }));
      setAsked(null);
      return yes ? work({ confirmDataLoss: true }) : null;
    }
  };
  const question = asked ? (
    <ConfirmModal title="Some values will be lost" confirmLabel={anyway} onCancel={() => asked.answer(false)} onConfirm={() => asked.answer(true)}>
      <p>{asked.loss}</p>
      <p>{LOSS_IS_FINAL}</p>
    </ConfirmModal>
  ) : null;
  return { guard, question };
}
