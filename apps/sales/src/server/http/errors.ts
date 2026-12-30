import { BadInput, Refusal } from '@sales-suite/app-builder';
import { DesignError, SaveError, type FieldError, type Json } from '@sales-suite/platform';
import type { ApiError } from '@sales-suite/platform/api';
import { FlowError, FlowNotActive, SessionNotFound } from '@sales-suite/platform/automation';
import { DataError, type DataErrorCode } from '@sales-suite/platform/import-export';
import { FilterError, LogicError, UnknownNameError } from '@sales-suite/platform/records';
import { ReportError, type ReportErrorCode } from '@sales-suite/platform/reports';
import { TooManyKeys } from '../team/ai-keys.js';
import { NEEDED, ProveFirst, SignInFirst, WaitFirst } from '../team/sign-in-errors.js';
import { TooBusy } from '../team/sign-in-password.js';

export interface ErrorAnswer {
  readonly status: number;
  readonly body: ApiError & { readonly waitSeconds?: number };
  /** Seconds after which the same request is worth another try: sent as `Retry-After`. */
  readonly retryAfter?: number;
  /** Something is wrong with the program, not with the request: it is logged. */
  readonly unexpected: boolean;
}

const DESIGN_STATUS: Readonly<Record<DesignError['code'], number>> = { NOT_FOUND: 404, DUPLICATE: 400, STALE: 409, LOCKED: 403, IN_USE: 409, INVALID: 400, NEEDS_CONFIRMATION: 400, NOT_ALLOWED: 403 };

const REPORT_STATUS: Readonly<Record<ReportErrorCode, number>> = { NOT_FOUND: 404, INVALID: 400, TOO_SLOW: 400, TOO_BIG: 400, BUSY: 503 };
const DATA_STATUS: Readonly<Record<DataErrorCode, number>> = { NOT_FOUND: 404, BAD_FILE: 400, BAD_PLAN: 400, WRONG_STEP: 409, NEEDS_CONFIRMATION: 400, STORAGE: 404, TOO_LARGE: 413, NOT_ALLOWED: 403 };

/** Codes of a refused save that mean "someone else was there before you" or "it is gone". */
const SAVE_STATUS: Readonly<Record<string, number>> = { CONFLICT: 409, ENTITY_IS_DELETED: 404, INSUFFICIENT_ACCESS_OR_READONLY: 403 };

/** What the person is told. An error that is not one of ours says nothing about its cause: it could hold SQL or a name. */
export function errorAnswer(error: unknown): ErrorAnswer {
  const answer = (status: number, message: string, more: Partial<ApiError> = {}): ErrorAnswer => ({ status, body: { message, ...more }, unexpected: false });

  if (error instanceof BadInput) return answer(400, error.message);
  // 401 says one thing only: sign in first. The pages show the sign-in when they get it.
  if (error instanceof SignInFirst) return answer(401, error.message);
  if (error instanceof WaitFirst) return { status: 429, body: { message: error.message, waitSeconds: error.waitSeconds }, retryAfter: error.waitSeconds, unexpected: false };
  if (error instanceof ProveFirst) return answer(400, error.message, { errors: error.missing.map((field) => ({ field, code: 'NEEDED', message: NEEDED[field] })) });
  if (error instanceof TooBusy) return { ...answer(503, error.message), retryAfter: 5 };
  if (error instanceof TooManyKeys) return answer(409, error.message);
  if (error instanceof Refusal) return answer(error.status, error.message, error.current === undefined ? {} : { current: error.current });
  if (error instanceof SaveError) return answer(statusOf(error.errors), firstMessage(error.errors), { errors: error.errors });
  if (error instanceof DesignError) {
    const { references, currentVersion, problems, missing } = error.details;
    const current = missing ? { missing } : currentVersion ?? references;
    return answer(DESIGN_STATUS[error.code], error.message, {
      // One entry for each thing that is wrong; the sentence above names the first or all of them.
      errors: (problems?.length ? [...new Set(problems)] : [error.message]).map((message) => ({ field: null, code: error.code, message })),
      ...(current !== undefined && { current: current as unknown as Json }),
    });
  }
  if (error instanceof ReportError) return answer(REPORT_STATUS[error.code], error.message, { errors: error.problems.map((p) => ({ field: p.at, code: error.code, message: p.message })) });
  if (error instanceof DataError) return answer(DATA_STATUS[error.code], error.message, { errors: [{ field: null, code: error.code, message: error.message }] });
  if (error instanceof FlowNotActive) return answer(404, error.message);
  if (error instanceof SessionNotFound) return answer(404, 'This window is not open any more. Start again.');
  if (error instanceof FlowError) {
    const { custom, message } = error.failure;
    return custom ? answer(400, custom.message, { errors: custom.errors }) : answer(400, message);
  }
  if (error instanceof FilterError || error instanceof LogicError || error instanceof UnknownNameError) return answer(400, error.message);

  const { statusCode, code } = (error ?? {}) as { statusCode?: unknown; code?: unknown };
  if (code === 'FST_ERR_CTP_BODY_TOO_LARGE') return answer(413, 'This is too large to send.');
  // PostgreSQL stopped a query that ran too long.
  if (code === '57014') return { ...answer(503, 'This took too long and was stopped. Narrow it down with a filter, or try again in a moment.'), unexpected: true };
  // A field or a table that was deleted in the Builder while this was being read.
  if (code === '42703' || code === '42P01') return { ...answer(409, 'Something here was just changed in the App Builder. Try again in a moment.'), unexpected: true };
  // A change of a design waited too long for a table that a backup was reading.
  if (code === '55P03') return answer(409, 'This is in use just now, perhaps by a backup that is being made. Nothing was changed. Try again in a minute.');
  if (code === '22P05' || code === '22021') return answer(400, 'This text holds a character that can\'t be saved. Take it out and try again.');
  if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) return answer(statusCode === 415 ? 415 : 400, 'The request could not be read.');
  return { status: 500, body: { message: 'Something went wrong here. Nothing was saved. Try again in a moment.' }, unexpected: true };
}

function statusOf(errors: readonly FieldError[]): number {
  const statuses = new Set(errors.map((e) => SAVE_STATUS[e.code] ?? 400));
  return statuses.size === 1 ? [...statuses][0]! : 400;
}

const firstMessage = (errors: readonly FieldError[]): string => errors.find((e) => e.field === null)?.message ?? errors[0]?.message ?? 'This could not be saved.';

/** For the log: where it happened, never what it said, because a database error quotes the values it failed on. */
export function errorForLog(error: unknown): { readonly error: string; readonly code?: string; readonly where: readonly string[] } {
  if (!(error instanceof Error)) return { error: typeof error, where: [] };
  const code = (error as { code?: unknown }).code;
  const where = (error.stack ?? '').split('\n').filter((l) => /^\s+at /.test(l)).slice(0, 8).map((l) => l.trim());
  return { error: error.name, ...(typeof code === 'string' && { code }), where };
}
