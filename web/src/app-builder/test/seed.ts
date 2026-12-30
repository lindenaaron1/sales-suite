import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { JsonObject } from '../engine';

/** What a design of the program holds in a new installation. */
export const seedBody = (kind: string, name: string): JsonObject =>
  (JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../../apps/sales/seed', kind, `${name}.json`), 'utf8')) as { readonly body: JsonObject }).body;
