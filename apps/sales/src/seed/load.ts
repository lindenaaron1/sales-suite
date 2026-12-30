import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunContext, UserContext } from '@sales-suite/platform';
import type { DesignStore } from '@sales-suite/platform/design-store';
import { resourceFolder } from '@sales-suite/platform/db';
import type { SeedFile } from './types.js';

/** Beside the server in the built program. */
export const SEED_FOLDER = resourceFolder(import.meta.url, '../../seed', 'seed');

/** Marks a version as the build's own. A design whose every version has this author was never changed by a person. */
export const BUILD_USER: UserContext = { id: 'build', role: 'system', values: {}, timeZone: 'UTC' };

export interface SeedPlatform {
  readonly designs: Pick<DesignStore, 'seed' | 'get' | 'versions' | 'save'>;
  context(user: UserContext, source: RunContext['source']): RunContext;
}

export interface SeedResult {
  /** New designs, and designs only the build has written so far that the build now has differently. */
  readonly written: number;
  readonly unchanged: number;
  /** Designs a person changed; the build leaves them as they are. */
  readonly keptByPeople: readonly string[];
  /** Designs a person deleted or renamed; the build does not bring them back. */
  readonly deletedByPeople: readonly string[];
}

/** Every design that comes with the program. */
export function readSeed(folder = SEED_FOLDER): SeedFile[] {
  return readdirSync(folder, { withFileTypes: true }).filter((d) => d.isDirectory()).flatMap(({ name: kind }) =>
    readdirSync(join(folder, kind)).filter((f) => f.endsWith('.json')).sort().flatMap((file) => {
      const content = JSON.parse(readFileSync(join(folder, kind, file), 'utf8')) as SeedFile | SeedFile[];
      return Array.isArray(content) ? content : [content];
    }));
}

/**
 * Puts the program's designs into the design store. Safe to run at every start: it adds what is missing, brings designs that
 * nobody has touched up to date, never overwrites one that a person changed, and leaves out one that a person deleted. An
 * app that a person changed gets only the tabs that are new in this build.
 */
export async function loadSeed(platform: SeedPlatform, seed: readonly SeedFile[] = readSeed()): Promise<SeedResult> {
  const ctx = platform.context(BUILD_USER, 'migration');
  const newTabs = new Set<string>();
  for (const name of new Set(seed.filter((d) => d.kind === 'app').flatMap(tabsOf))) if (!(await platform.designs.get(ctx, { kind: 'tab', name }))) newTabs.add(name);
  const first = await platform.designs.seed(ctx, seed, { existing: 'keep' });

  const untouched: SeedFile[] = [];
  const keptByPeople: string[] = [];
  const deleted = new Set(first.deleted);
  for (const design of first.kept === 0 ? [] : seed) {
    if (deleted.has(`${design.kind} ${design.name}`)) continue;
    const versions = await platform.designs.versions(ctx, design);
    if (versions.every((v) => v.savedBy === BUILD_USER.id)) untouched.push(design);
    else {
      keptByPeople.push(`${design.kind} ${design.name}`);
      if (design.kind === 'app') await addTabs(platform, ctx, design, [...newTabs].filter((name) => !deleted.has(`tab ${name}`)));
    }
  }
  const second = untouched.length > 0 ? await platform.designs.seed(ctx, untouched, { existing: 'replace' }) : { written: 0 };
  const written = first.written + second.written;
  return { written, unchanged: seed.length - written - keptByPeople.length - deleted.size, keptByPeople, deletedByPeople: first.deleted };
}

const tabsOf = ({ body }: Pick<SeedFile, 'body'>): readonly string[] => (body['tabs'] as readonly string[] | undefined) ?? [];

/** Each goes right after the tab that comes before it in the build's app. Everything else in the app stays as the person made it. */
async function addTabs({ designs }: SeedPlatform, ctx: RunContext, build: SeedFile, names: readonly string[]): Promise<void> {
  const app = (await designs.get(ctx, { kind: 'app', name: build.name }))!;
  const tabs = [...tabsOf(app)];
  const missing = tabsOf(build).filter((name) => names.includes(name) && !tabs.includes(name));
  if (missing.length === 0) return;
  for (const name of missing) {
    const place = tabsOf(build).indexOf(name);
    const before = tabs.indexOf(tabsOf(build)[place - 1] ?? '');
    tabs.splice(place > 0 && before < 0 ? tabs.length : before + 1, 0, name);
  }
  await designs.save(ctx, { kind: 'app', name: app.name, label: app.label, body: { ...app.body, tabs }, baseVersion: app.version, summary: 'Added the new tabs of this version' });
}

/** The `$Label` texts as they are now, for `createPlatform`'s `labels`. Read again after a text changes. */
export async function labelTexts(designs: Pick<DesignStore, 'list'>, ctx: RunContext): Promise<Record<string, string>> {
  const texts = await designs.list<{ value?: string }>(ctx, { kind: 'text' });
  return Object.fromEntries(texts.map((t) => [t.name, t.body.value ?? '']));
}
