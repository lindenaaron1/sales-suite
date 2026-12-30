import type { RunContext } from '@sales-suite/platform';
import { walkTexts, type DesignUse, type UseTarget } from '@sales-suite/platform/design-store';
import type { BuilderDeps } from './deps.js';
import { inPlainWords } from './plain-places.js';
import { withWaysOut } from './take-out.js';

/** Where a design is used. */
export async function usesOf(deps: BuilderDeps, ctx: RunContext, target: UseTarget): Promise<readonly DesignUse[]> {
  const found = await deps.platform.designs.whereUsed(ctx, target);
  // The tab of an app page goes with the page: what counts is who shows the tab.
  const uses = target.kind !== 'page' ? found
    : (await Promise.all(found.map((u) => (u.kind === 'tab' ? deps.platform.designs.whereUsed(ctx, u) : [u])))).flat();
  return forPeople(deps, ctx, target, uses);
}

/** Uses as the windows show them: in plain words, with names, and with whether a button can take each one out. */
export async function forPeople(deps: BuilderDeps, ctx: RunContext, target: UseTarget, uses: readonly DesignUse[]): Promise<readonly DesignUse[]> {
  const names = await deps.names(ctx, uses.flatMap((u) => u.ownerId ?? []));
  const named = (await withWaysOut(deps, ctx, target, uses)).map(({ ownerId, ...use }) => {
    const name = ownerId && names.get(ownerId);
    return name ? { ...use, label: use.label.replace('another person', () => name) } : use;
  });
  return inPlainWords(deps, ctx, named);
}

const WORDS: ReadonlySet<string> = new Set(['label', 'masterLabel', 'description', 'helpText', 'inlineHelpText']);
/** Those of the uses whose design names this value of the picklist: by itself, in a list, or in quotes in a formula. */
export async function naming(deps: BuilderDeps, ctx: RunContext, uses: readonly DesignUse[], value: string): Promise<readonly DesignUse[]> {
  const names = await Promise.all(uses.map(async ({ kind, name }) => {
    const design = name ? await deps.platform.designs.get(ctx, { kind, name }) : null;
    let found = false;
    if (design) {
      walkTexts(design.body, (key, text) => {
        found ||= !WORDS.has(key) && (text === value || text.split(/[;,]/).some((part) => part.trim() === value) || [`"${value}"`, `'${value}'`].some((quoted) => text.includes(quoted)));
      });
    }
    return found;
  }));
  return uses.filter((_, i) => names[i]);
}
