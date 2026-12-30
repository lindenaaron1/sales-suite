import fs from 'node:fs';
import path from 'node:path';
import type { DescribeView, JsonObject } from '../../engine';
import { catalogOf } from '../model/scope';
import type { LockedPart } from '../model/locks';
import type { Catalog } from '../flow';
import { buildModel } from '../../../../../packages/platform/src/records/model-build';
import type { KindSnapshot } from '../../../../../packages/platform/src/design-store/snapshots';

const SAMPLES = path.resolve(import.meta.dirname, '../../../../e2e/samples');
const SEED = path.resolve(import.meta.dirname, '../../../../../apps/sales/seed');
const read = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T;

export interface SeedFlow { readonly name: string; readonly label: string; readonly body: JsonObject; readonly locked?: boolean; readonly lockedParts?: readonly LockedPart[] }
/** The automations of the program, and the bigger ones the browser tests use. */
export const FLOWS: readonly SeedFlow[] = [path.join(SEED, 'flow'), SAMPLES].flatMap((folder) => fs.readdirSync(folder).filter((f) => f.endsWith('.json')).map((f) => read<SeedFlow>(path.join(folder, f))));
export const flowNamed = (name: string): SeedFlow => FLOWS.find((f) => f.name === name)!;

interface AnyDesign { readonly name: string; readonly label: string; readonly body: JsonObject }
const designs = (kind: string): AnyDesign[] => {
  const folder = path.join(SEED, kind);
  return fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => f.endsWith('.json')).flatMap((f) => read<AnyDesign | AnyDesign[]>(path.join(folder, f))) : [];
};
const snapshot = (kind: string): KindSnapshot => new Map(designs(kind).map((d) => [d.name.toLowerCase(), { newest: { ...d, locked: false }, active: d, lockedParts: [] }])) as unknown as KindSnapshot;

let known: Catalog | null = null;
/** Every object and field of the seed, as the screens get them from the server. */
export function seedCatalog(): Catalog {
  if (!known) {
    const model = buildModel({ objects: snapshot('object'), fields: snapshot('field'), rules: snapshot('validationRule'), valueSets: snapshot('globalValueSet') });
    known = catalogOf([...model.objects.values()].map((o) => ({ ...o.def, fields: o.fields, childRelationships: [] }) as DescribeView));
  }
  return known;
}
