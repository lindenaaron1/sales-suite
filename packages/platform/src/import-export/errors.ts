export type DataErrorCode = 'NOT_FOUND' | 'BAD_FILE' | 'BAD_PLAN' | 'WRONG_STEP' | 'NEEDS_CONFIRMATION' | 'STORAGE' | 'TOO_LARGE' | 'NOT_ALLOWED';

/** A refusal in words for the person. It never holds a value from a file or a record. */
export class DataError extends Error {
  constructor(readonly code: DataErrorCode, message: string) {
    super(message);
    this.name = 'DataError';
  }
}

/**
 * What may go into a log about any error: its kind and code. The messages of PostgreSQL and of file readers can quote the
 * value that was wrong, so they stay out.
 */
export function safeReason(error: unknown): string {
  if (error instanceof DataError) return `${error.code}: ${error.message}`;
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown };
  return [typeof name === 'string' ? name : 'Error', ...(typeof code === 'string' ? [code] : [])].join(' ');
}
