import { SAID } from '@sales-suite/platform/api';
import type { Kind } from './formats/index.js';
import { linkOf } from './links.js';
import { PlainError, type JsonObject, type Program } from './program.js';

/** A refusal of something that only the person does. */
const isForThePerson = (error: PlainError): boolean => error.status === 403 && error.message.includes('The person ') && error.message.endsWith(SAID.personDoes);

/**
 * Adds to such a refusal what it means and the place where the person does it. Every other error stays as it is.
 * `design` is null when it isn't there: then the link leads to the App Builder itself.
 */
export async function forThePerson(program: Program, design: { readonly kind: Kind; readonly name: string; readonly body: JsonObject } | null, error: unknown, now: string): Promise<unknown> {
  if (!(error instanceof PlainError) || !isForThePerson(error)) return error;
  return new PlainError(`${error.message} ${now}, and give them this link: ${design ? await linkOf(program, design) : `${program.url}/builder`}`, 403);
}

/** What the AI program does next, after a change that was not kept. */
export const NOT_KEPT = 'Nothing was saved. Tell the person in plain words what you wanted to change';
