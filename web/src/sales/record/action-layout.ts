import type { LayoutSection } from '../../../../packages/platform/src/page-engine/index.js';

/** The design of a quick action, as far as its window needs it. */
export interface QuickActionBody {
  readonly type?: string;
  readonly targetObject?: string;
  readonly quickActionLayout?: {
    readonly layoutSectionStyle?: string;
    readonly quickActionLayoutColumns?: readonly { readonly quickActionLayoutItems?: readonly { readonly field?: string; readonly emptySpace?: boolean; readonly uiBehavior?: string }[] }[];
  };
}

const BEHAVIOR: Readonly<Record<string, 'required' | 'readonly'>> = { Required: 'required', Readonly: 'readonly' };
export function sectionsOf(body: QuickActionBody): readonly LayoutSection[] {
  const columns = (body.quickActionLayout?.quickActionLayoutColumns ?? []).map((c) => (c.quickActionLayoutItems ?? []).map((i) => ({ field: i.field ?? null, behavior: BEHAVIOR[i.uiBehavior ?? ''] ?? 'edit' as const })));
  return [{ label: '', headingOnDetail: false, headingOnEdit: false, tabOrder: 'topDown', columns }];
}
