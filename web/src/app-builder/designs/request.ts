import { useState } from 'react';
import { messageOf } from '../api/client';

/** Runs one request at a time and keeps what went wrong. */
export function useRequest(): { readonly busy: boolean; readonly error: string | null; readonly clear: () => void; readonly run: (work: () => Promise<void>) => Promise<void> } {
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  return {
    ...state, clear: () => setState({ busy: false, error: null }),
    run: async (work) => {
      setState({ busy: true, error: null });
      try {
        await work();
        setState({ busy: false, error: null });
      } catch (e) {
        setState({ busy: false, error: messageOf(e) });
      }
    },
  };
}
