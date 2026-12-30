import type { RunContext } from '@sales-suite/platform';
import type { ExportSources } from '@sales-suite/platform/import-export';
import type { Core } from '../core/core.js';
import type { SalesCall } from '../http/route.js';
import { wholeList } from '../lists/list-query.js';
import { Views } from '../records/views.js';
import { visibleDesign } from './visible-design.js';

/** What the lists read of a call; an export goes on after its request, so there is no address or body. */
export type Person = Pick<SalesCall, 'core' | 'ctx' | 'views' | 'user'>;

const personOf = (core: Core, given: RunContext): Person => {
  const ctx = given as SalesCall['ctx'];
  return { core, ctx, user: ctx.user, views: new Views(core, ctx) };
};

/** Lists and reports as an export wants them: the same rows and columns as on the screen, all of them. */
export function exportSources(core: () => Core): ExportSources {
  return {
    async list(ctx, { object, name, query }) {
      const list = await wholeList(personOf(core(), ctx), object, name, query);
      // The export engine says "This can't be exported." when there is no such list.
      return list as NonNullable<typeof list>;
    },
    async report(ctx, name, layout, body) {
      await visibleDesign(core(), ctx, 'report', name);
      return core().reports.export(ctx, body ? { body } : { name }, layout);
    },
  };
}

