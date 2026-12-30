export interface LeaseOptions {
  /** How long the lease lasts without a renewal. */
  readonly seconds: number;
  /** After this long without progress the lease is no longer renewed, so that another try can take the work over. */
  readonly stuckSeconds: number;
  /** Renews the lease and gives how far the work is, in any form that changes when it moves. */
  readonly renew: () => Promise<string | number>;
  /** Told once, when the renewals end because nothing moved. */
  readonly onStuck: () => void;
}

/** Work that has not moved for this long hangs, such as a file read that never answers. No batch and no part of a file takes as long. */
export const STUCK_SECONDS = 600;

/** Keeps a lease through parts that take long, but not for work that hangs. Gives the function that ends it. */
export function holdLease({ seconds, stuckSeconds, renew, onStuck }: LeaseOptions): () => void {
  let timer: NodeJS.Timeout;
  let isOver = false;
  let last: string | number | null = null;
  let movedAt = performance.now();
  const beat = async (): Promise<void> => {
    // When a renewal fails, the work itself finds out whether the lease is still its own.
    const now = await renew().catch(() => last);
    if (isOver) return;
    if (now !== last) {
      last = now;
      movedAt = performance.now();
    } else if (performance.now() - movedAt > stuckSeconds * 1000) return onStuck();
    next();
  };
  const next = (): void => {
    timer = setTimeout(() => void beat(), Math.max((seconds * 1000) / 3, 1000));
    timer.unref();
  };
  next();
  return () => {
    isOver = true;
    clearTimeout(timer);
  };
}
