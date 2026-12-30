import type { Core } from './core.js';

/** What a stop of the program would interrupt, in words for the person; null when nothing goes on. */
export async function workGoingOn({ pageDb, backups }: Pick<Core, 'pageDb' | 'backups'>): Promise<string | null> {
  const { rows: [so] } = await pageDb.query<{ imports: boolean; exports: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM crm_imports WHERE status IN ('previewing', 'backing-up', 'running', 'undoing')) AS imports, EXISTS (SELECT 1 FROM crm_exports WHERE status = 'running') AS exports`);
  if (so!.imports) return 'An import is still running.';
  if (so!.exports) return 'An export is still being made.';
  return backups.isGoing ? 'A backup is being made.' : null;
}
