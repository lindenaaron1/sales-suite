import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The parts of the server that a team needs. While one of them is missing there is nobody to sign in, so the tests here
 * that need people are skipped and say which part they wait for. As soon as all are there, nothing is skipped any more.
 */
const NEEDED = ['server/routes/team-people.ts', 'server/routes/team-rights.ts', 'server/team/rights.ts'] as const;

const there = (file: string): boolean => existsSync(fileURLToPath(new URL(`../../src/${file}`, import.meta.url)));

export const MISSING: readonly string[] = NEEDED.filter((file) => !there(file));
export const JOINED = MISSING.length === 0;
/** For the title of what is skipped. */
export const WAITS = JOINED ? '' : ` (waits for ${MISSING.join(', ')})`;
