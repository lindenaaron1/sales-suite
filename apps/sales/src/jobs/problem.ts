import type { LogLine } from '../server/http/app.js';

/** Takes what a job tells while it works: counts, never a value. */
export type Say = (line: LogLine) => void;

/** The message is ours and holds no personal data, so it may be logged and shown. */
export class JobProblem extends Error {
  override readonly name = 'JobProblem';
  /** What the job did all the same, for the list of its runs. */
  readonly counts: Readonly<Record<string, number>>;

  constructor(message: string, { counts = {}, ...options }: ErrorOptions & { readonly counts?: Readonly<Record<string, number>> } = {}) {
    super(message, options);
    this.counts = counts;
  }
}
