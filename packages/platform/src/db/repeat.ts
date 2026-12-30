export interface TransactionOptions {
  /**
   * The work touches nothing but this database, so it may run again from the start when PostgreSQL gave it up for the sake
   * of another transaction. Has no effect inside a transaction: only the outermost one can start again.
   */
  readonly repeatable?: boolean;
}

const ATTEMPTS = 4;

/** Two transactions waited for each other (40P01), or changed the same thing at the same moment (40001). */
export function isConflict(error: unknown): boolean {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return code === '40P01' || code === '40001';
}

export async function repeating<T>(attempt: () => Promise<T>, options: TransactionOptions | undefined): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await attempt();
    } catch (error) {
      if (!options?.repeatable || tries === ATTEMPTS || !isConflict(error)) throw error;
      // Different waits, or the same two would meet again.
      await new Promise((done) => { setTimeout(done, tries * 20 + Math.random() * tries * 80); });
    }
  }
}
