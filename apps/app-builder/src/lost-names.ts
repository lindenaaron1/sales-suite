import { DesignError, type DesignKind, type Json, type JsonObject, type RunContext } from '@sales-suite/platform';
import { programText } from '@sales-suite/platform/page-engine';
import type { BuilderDeps } from './deps.js';

interface Named {
  readonly kind: DesignKind;
  readonly name: string;
  readonly body: JsonObject;
}

type Asked = Pick<BuilderDeps, 'platform' | 'readsSetting'>;

const words = (value: Json | undefined): readonly string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : typeof value === 'string' && value !== '' ? [value] : []);
const parts = (value: Json | undefined): readonly JsonObject[] => (Array.isArray(value) ? value.filter((v): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v)) : []);

/**
 * Names in a design that lead nowhere, each as a sentence. What the design had before is not said again: a person can
 * still change a dashboard after one of its reports was deleted.
 */
export async function lostNames(deps: Asked, ctx: RunContext, design: Named, before: JsonObject | null): Promise<readonly string[]> {
  const lost = await lostIn(deps, ctx, design);
  if (before === null) return [...await strangers(deps, ctx, design), ...lost];
  if (lost.length === 0) return lost;
  const known = new Set(await lostIn(deps, ctx, { ...design, body: before }));
  return lost.filter((l) => !known.has(l));
}

/** For the routes of the pages that save a design themselves. */
export async function refuseLostNames(deps: Asked, ctx: RunContext, design: Named, before: JsonObject | null): Promise<void> {
  const lost = await lostNames(deps, ctx, design, before);
  if (lost.length > 0) throw new DesignError('INVALID', lost[0]!, { problems: lost });
}

async function lostIn({ platform: { designs, resolveField } }: Asked, ctx: RunContext, { kind, name, body }: Named): Promise<readonly string[]> {
  const without = async (names: readonly string[], isThere: (name: string) => Promise<boolean>, say: (name: string) => string): Promise<string[]> => {
    const wanted = [...new Set(names)];
    const there = await Promise.all(wanted.map(isThere));
    return wanted.filter((_, i) => !there[i]).map(say);
  };
  const design = (of: DesignKind) => async (wanted: string): Promise<boolean> => (await designs.get(ctx, { kind: of, name: wanted })) !== null;
  const object = name.split('.')[0]!;
  const fields = (paths: readonly string[]): Promise<string[]> => {
    const follow = resolveField.forOneQuestion?.(ctx) ?? resolveField;
    return without(paths, async (path) => (await follow(ctx, object, path)) !== null, (path) => `There is no field "${path}" on ${object}.`);
  };
  switch (kind) {
    case 'listView': return fields([...words(body['columns']), ...words(body['sortField'])]);
    case 'compactLayout': return fields(words(body['fields']));
    case 'app': return [
      ...await without(words(body['tabs']), design('tab'), (tab) => `There is no tab "${tab}".`),
      ...await without(words(body['utilityBar']), design('page'), (page) => `There is no utility bar "${page}".`),
    ];
    case 'dashboard': {
      const reports = parts(body['dashboardGridComponents']).flatMap((c) => words((c['dashboardComponent'] as JsonObject | null | undefined)?.['report']));
      return without(reports, design('report'), (report) => `There is no report "${report}".`);
    }
    default: return [];
  }
}

/** The program finds its texts and settings by their names, so a new one with any other name would do nothing. */
async function strangers({ platform: { designs }, readsSetting }: Asked, ctx: RunContext, { kind, name }: Named): Promise<readonly string[]> {
  if (kind === 'text' && !programText(name)) return [`The program shows no text named "${name}". Change one of the texts that are there.`];
  if (kind !== 'setting') return [];
  const read = readsSetting(name);
  const isRead = read !== null && (read.object === null || (await designs.get(ctx, { kind: 'object', name: read.object })) !== null);
  return isRead ? [] : [`The program reads no setting named "${name}". Change one of the settings that are there.`];
}
