import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/** Under assets/, because the server sends any other address it doesn't know to the program's page. */
export const LICENCES_FILE = 'assets/licences.txt';

export const licencesText = (): string => readFileSync(path.resolve(import.meta.dirname, '../vendor/licences.txt'), 'utf8');

/** The build drops comments, and with them the notices these licences ask to pass on, so the program serves them as a file. */
export function licences(): Plugin {
  return {
    name: 'ui-licences',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: LICENCES_FILE, source: licencesText() });
    },
  };
}
