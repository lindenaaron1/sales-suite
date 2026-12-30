import { automationMigrations } from '@sales-suite/platform/automation';
import { readMigrations, resourceFolder } from '@sales-suite/platform/db';
import { importExportMigrations } from '@sales-suite/platform/import-export';
import { reportMigrations } from '@sales-suite/platform/reports';

/** Every table beside the platform's own, in their order. */
export const salesMigrations = async () => [
  ...await automationMigrations(), ...await reportMigrations(), ...await importExportMigrations(), ...await readMigrations(resourceFolder(import.meta.url, '../migrations', 'migrations/sales'), 'sales'),
];
