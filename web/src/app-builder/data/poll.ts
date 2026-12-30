import { useEffect } from 'react';
import { useLoad, type Loaded } from '../../sales/api/context';
import { mayLookAgain } from '../../lib/look-again';

/** `useLoad` that asks again while `busy` says the server is still at work, and more slowly while it can't be reached. */
export function usePolled<T>(key: string | null, load: () => Promise<T>, busy: (data: T) => boolean, everyMs = 1000): Loaded<T> {
  const loaded = useLoad(key, load);
  const { data, error, loading, reload } = loaded;
  const waiting = data !== null && busy(data);
  useEffect(() => {
    if (!waiting || loading) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    // Without a look the clock still goes on, so that it asks again once the person is back.
    const next = (): void => { timer = setTimeout(() => { if (mayLookAgain()) reload(); else next(); }, error ? everyMs * 5 : everyMs); };
    next();
    return () => clearTimeout(timer);
  }, [waiting, loading, data, error, reload, everyMs]);
  return loaded;
}
