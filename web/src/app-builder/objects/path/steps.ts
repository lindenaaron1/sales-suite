import type { FieldDef, JsonObject, PathBody } from '../../engine';

export type PathStep = PathBody['pathAssistantSteps'][number];
export interface PathDraft {
  readonly label: string;
  readonly name: string;
  readonly picklistField: string;
  readonly active: boolean;
  readonly celebrations: boolean;
  readonly frequency: NonNullable<PathBody['celebrationFrequency']>;
  readonly steps: readonly PathStep[];
}
export const MAX_KEY_FIELDS = 5;
export const MAX_GUIDANCE = 1000;

/** One step for each active value of the picklist, in its order; what was written for a value stays with it. */
export function stepsFor(field: FieldDef | undefined, before: readonly PathStep[]): readonly PathStep[] {
  if (!field) return before;
  return (field.picklist ?? []).filter((v) => v.active !== false).map((v) => ({ ...(before.find((s) => s.picklistValueName === v.value) ?? { picklistValueName: v.value }), label: v.label }));
}

/** What people read of the guidance: the limit counts no tags. */
export function guidanceLength(html: string | null | undefined): number {
  return (html ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&(?:amp|lt|gt|quot|#39);/g, '.').length;
}

export const pathDraft = (label: string, name: string, body: PathBody | null): PathDraft => ({
  label, name, picklistField: body?.picklistField ?? '', active: body?.active ?? false, celebrations: body?.celebrations ?? false, frequency: body?.celebrationFrequency ?? 'Always', steps: body?.pathAssistantSteps ?? [],
});

export function pathBody(d: PathDraft, object: string, before: PathBody | null): JsonObject {
  return {
    recordTypeName: '__MASTER__', ...(before as unknown as JsonObject | null), masterLabel: d.label.trim(), object, picklistField: d.picklistField, active: d.active, celebrations: d.celebrations,
    ...(d.celebrations && { celebrationFrequency: d.frequency }),
    pathAssistantSteps: d.steps.map(({ fieldNames, info, celebrate, ...s }) => ({ ...s, ...(fieldNames?.length && { fieldNames: [...fieldNames] }), ...(guidanceLength(info) > 0 && { info: info! }), ...(d.celebrations && celebrate && { celebrate: true }) })),
  };
}
