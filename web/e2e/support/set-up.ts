import { existsSync } from 'node:fs';
import path from 'node:path';
import { fill } from './records';
import { INSTALLED, newInstallation, Program, removeInstallation, WEB, type Installation } from './server';

/** Starts the program twice and keeps what it wrote: a new installation, and one with made-up records. Every test begins with a copy. */
export default async function setUp(): Promise<() => Promise<void>> {
  if (!INSTALLED && !existsSync(path.join(WEB, 'index.html'))) throw new Error('Build the program first: npm run build');
  const made: Installation[] = [];
  const keep = (name: string, installation: Installation): void => { made.push(installation); process.env[name] = JSON.stringify(installation); };

  const empty = await newInstallation();
  keep('BROWSER_TEST_EMPTY', empty);
  await (await Program.start(empty)).stop();

  const filled = await newInstallation(empty);
  keep('BROWSER_TEST_FILLED', filled);
  const program = await Program.start(filled);
  try { await fill(program); } finally { await program.stop(); }
  return async () => { for (const one of made) await removeInstallation(one); };
}
