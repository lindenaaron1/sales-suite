import type { RunContext } from '../contracts.js';
import { readMigrations, resourceFolder, type Migration } from '../db/index.js';
import { createExports, type Exports } from './exports/service.js';
import { createImports, type Imports } from './imports/service.js';
import type { ImportExportOptions } from './options.js';

export interface ImportExport {
  readonly imports: Imports;
  readonly exports: Exports;
  /** Goes on with what a stopped server left behind: at every start, and once a minute. */
  resume(ctx: RunContext): Promise<number>;
  /** Takes away what is past its time: once an hour. */
  purge(ctx: RunContext): Promise<number>;
  /** Resolves when this server has no import or export at work. */
  idle(): Promise<void>;
}

export function createImportExport(options: ImportExportOptions): ImportExport {
  const imports = createImports(options);
  const exports = createExports(options);
  return {
    imports, exports,
    resume: async (ctx) => (await imports.resume(ctx)) + (await exports.resume(ctx)),
    purge: async (ctx) => (await imports.purge(ctx)) + (await exports.purge(ctx)),
    idle: async () => { await Promise.all([imports.finished(), exports.finished()]); },
  };
}

export function importExportMigrations(): Promise<Migration[]> {
  return readMigrations(resourceFolder(import.meta.url, './migrations', 'migrations/import-export'), 'import-export');
}

export { DataError, type DataErrorCode } from './errors.js';
export { localFileStore, type Content, type FileStore, type StoredFile } from './files/store.js';
export type { FinishedEvent, ImportExportOptions } from './options.js';
export type { Exports } from './exports/service.js';
export { tableFile } from './exports/service.js';
export type { ExportSources, SourceQuery } from './exports/sources.js';
export type { StoredTable } from './exports/stored.js';
export type { Imports, UploadRequest } from './imports/service.js';
export type { WhichResults } from './imports/results.js';
export { applyMap } from './imports/fields.js';
export { undoableStill } from './imports/undo.js';
export { readBackup } from './imports/backup.js';
export type { CleanRow, CleanUpdate } from './imports/rows.js';
export { dataRows, inspectTable, type OpenFile, type SheetRow, type TableInfo, type TableSource } from './read/table.js';
export type { ExportColumn, ExportRow, ExportTable } from './write/cells.js';
