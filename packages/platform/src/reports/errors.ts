import type { DesignProblem } from '../api.js';
import { FormulaCompileError } from '../formula/index.js';
import { UnknownNameError } from '../records/model.js';
import { FilterError } from '../records/query/conditions.js';
import { LogicError } from '../records/query/logic.js';

export type ReportErrorCode = 'NOT_FOUND' | 'INVALID' | 'TOO_SLOW' | 'TOO_BIG' | 'BUSY';

/** A report or dashboard that cannot be shown. The message is written for the person looking at it. */
export class ReportError extends Error {
  constructor(readonly code: ReportErrorCode, message: string, readonly problems: readonly DesignProblem[] = []) {
    super(message);
    this.name = 'ReportError';
  }
}

/** Collects what is wrong with a body, so that the Builder can show everything at once. */
export class Problems {
  readonly list: DesignProblem[] = [];

  error(at: string, message: string): void {
    this.list.push({ severity: 'error', message, at });
  }

  warn(at: string, message: string): void {
    this.list.push({ severity: 'warning', message, at });
  }

  /** Runs one check; a refusal by the engines below becomes a problem at this place. */
  try<T>(at: string, work: () => T): T | null {
    try {
      return work();
    } catch (error) {
      this.error(at, plainMessage(error));
      return null;
    }
  }

  get failed(): boolean {
    return this.list.some((p) => p.severity === 'error');
  }

  stop(): void {
    const errors = this.list.filter((p) => p.severity === 'error');
    if (errors.length > 0) throw new ReportError('INVALID', errors[0]!.message, this.list);
  }
}

/** The message of an error that is about the design; anything else is a fault of the program and goes on. */
export function plainMessage(error: unknown): string {
  if (error instanceof ReportError || error instanceof FilterError || error instanceof LogicError || error instanceof UnknownNameError) return error.message;
  if (error instanceof FormulaCompileError) return error.errors[0]?.message ?? error.message;
  throw error;
}

/** PostgreSQL's "statement timeout" and "out of memory or disk for this query" in plain words. */
export function fromDatabaseError(error: unknown): unknown {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === '57014') return new ReportError('TOO_SLOW', 'This report took too long, so it was stopped. Add a filter, or hide the detail rows, and run it again.');
  if (code === '53200' || code === '53400' || code === '54000') return new ReportError('TOO_BIG', 'This report is too big to run. Add a filter or remove some columns.');
  return error;
}
