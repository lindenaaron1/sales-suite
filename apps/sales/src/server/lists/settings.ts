import { listSetting, listSettingsOf, type ListSettings } from '@sales-suite/platform/page-engine';
import type { SalesCall } from '../http/route.js';

/** How the lists of an object start out, without the fields that were deleted since. */
export async function listSettings({ core, ctx, views }: Pick<SalesCall, 'core' | 'ctx' | 'views'>, object: string): Promise<ListSettings> {
  const design = await core.platform.designs.getActive(ctx, { kind: 'setting', name: listSetting(object) });
  const settings = listSettingsOf(object, design?.body as Readonly<Record<string, unknown>> | undefined);
  const known = new Set((await views.schemas.describe(object)).fields.map((f) => f.name));
  const there = (fields: readonly string[]): readonly string[] => fields.filter((f) => known.has(f));
  const pickColumns = there(settings.pickColumns);
  if (!settings.intelligence) return { ...settings, pickColumns };
  const { columns, editable, filterFields, idleDays } = settings.intelligence;
  return { ...settings, pickColumns, intelligence: { columns: there(columns), editable: there(editable), filterFields: there(filterFields), idleDays } };
}
