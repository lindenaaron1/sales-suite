import type { FolderLevel, FolderView } from '@sales-suite/platform/folders-api';
import type { SalesCall } from '../http/route.js';

export const FOLDERS = { report: 'reportFolder', dashboard: 'dashboardFolder' } as const;
export type ItemKind = keyof typeof FOLDERS;

/** The owner manages every report, dashboard and folder. */
export const LEVEL: FolderLevel = 'manage';

/** Every folder, also an empty one. */
export async function foldersOf({ core, ctx, params }: SalesCall): Promise<readonly FolderView[]> {
  const kind = FOLDERS[params.oneOf('kind', ['report', 'dashboard'] as const)];
  const folders = await core.platform.designs.listActive(ctx, { kind });
  const { rows } = await ctx.db.query<{ id: string; created_by: string }>('SELECT id, created_by FROM crm_designs WHERE kind = $1', [kind]);
  const makers = new Map(rows.map((r) => [r.id, r.created_by]));
  return folders.map(({ id, name, label }) => ({ name, label, createdBy: makers.get(id) ?? '', level: LEVEL }));
}
