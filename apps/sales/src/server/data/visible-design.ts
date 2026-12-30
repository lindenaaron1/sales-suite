import type { Design, RunContext } from '@sales-suite/platform';
import { notFound } from '@sales-suite/app-builder';
import type { Core } from '../core/core.js';

/** A report or a dashboard that is active. The engines take any name, so this is asked first. */
export async function visibleDesign({ platform }: Pick<Core, 'platform'>, ctx: RunContext, kind: 'report' | 'dashboard', name: string): Promise<Design> {
  const design = await platform.designs.getActive(ctx, { kind, name });
  if (!design || (design.ownerId !== null && design.ownerId !== ctx.user.id)) throw notFound(`This ${kind}`);
  return design;
}
