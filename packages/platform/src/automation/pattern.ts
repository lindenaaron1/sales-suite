import { createContext, Script } from 'node:vm';

/** Milliseconds. A test that needs longer would hold up everybody on this server. */
const LONGEST = 50;

const context = createContext({ pattern: '', value: '' });
const test = new Script('new RegExp(`^(?:${pattern})$`).test(value)');

/** Whether the whole text matches a pattern somebody wrote. One that takes too long doesn't match; one that is no regular expression asks for nothing. */
export function matchesPattern(pattern: string, value: string): boolean {
  Object.assign(context, { pattern, value });
  try {
    return test.runInContext(context, { timeout: LONGEST }) === true;
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') return false;
    if ((error as Error).name === 'SyntaxError') return true;
    throw error;
  }
}
