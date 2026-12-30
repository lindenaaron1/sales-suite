import type { Design, RunContext } from '../contracts.js';
import type { DesignStore } from '../design-store/types.js';
import type { LayoutBody } from './layout.js';

/** The page layout an object names (`layoutAssignment`, the part after the dot), or its first one by label. */
export async function layoutInUse(designs: Pick<DesignStore, 'getActive' | 'listActive'>, ctx: RunContext, object: string): Promise<Design<LayoutBody> | null> {
  const [layouts, def] = await Promise.all([
    designs.listActive<LayoutBody>(ctx, { kind: 'layout', object }), designs.getActive<{ layoutAssignment?: string }>(ctx, { kind: 'object', name: object }),
  ]);
  const named = def?.body.layoutAssignment;
  return layouts.find((l) => named !== undefined && l.name.toLowerCase() === `${object}.${named}`.toLowerCase()) ?? layouts[0] ?? null;
}
