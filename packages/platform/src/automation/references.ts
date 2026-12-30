import type { FlowBody } from './metadata.js';

const MERGE = /\{!([^{}]*)\}/g;

export function mergePaths(text: string): string[] {
  return [...text.matchAll(MERGE)].map((m) => m[1]!.trim());
}

/** Replaces every `{!path}`. */
export function replaceMerges(text: string, value: (path: string) => string): string {
  return text.replace(MERGE, (_, path: string) => value(path.trim()));
}

export interface ReferenceSite {
  /** `Get_Lead.Status`, `$Record.Phone`, `varOppId`. */
  readonly path: string;
  /** What asks for it, for the few places where a whole record is not needed. */
  readonly use: 'loop' | 'empty' | 'count' | 'target' | 'value';
  /** The element or resource it stands in. */
  readonly owner: string;
}

const DIRECT = new Set([
  'elementReference', 'leftValueReference', 'assignToReference', 'collectionReference', 'inputReference', 'outputReference',
  'assignRecordIdToReference', 'assignNextValueToReference', 'transformValueReference', 'resumeDateReference',
]);
const TARGETS = new Set(['outputReference', 'assignRecordIdToReference', 'assignNextValueToReference']);
const EMPTY = new Set(['IsNull', 'IsEmpty', 'IsBlank']);

const FORMULAS: ReadonlySet<string> = new Set(['expression', 'formulaExpression', 'formula', 'filterFormula']);

/**
 * A formula also takes `Get_Boat.Lead__r.Company` without the marks `{!}` that a reference has elsewhere. Apart from
 * `referencesOf`, because words inside quotes look the same.
 */
export function namesInFormulas(value: unknown, key = ''): string[] {
  // A name is looked for from its first letter only: from every letter on, one long word would take minutes.
  if (typeof value === 'string') return FORMULAS.has(key) ? value.match(/(?:\$|(?<!\w))\w+(?:\.\w+)+/g) ?? [] : [];
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([name, child]) => namesInFormulas(child, name));
}

/** Every place in an automation that names a resource, a record or a field of one. */
export function referencesOf(body: FlowBody): ReferenceSite[] {
  const sites: ReferenceSite[] = [];
  const walk = (value: unknown, owner: string, inOutputs: boolean): void => {
    if (typeof value === 'string') {
      for (const path of value.includes('{!') ? mergePaths(value) : []) sites.push({ path, use: 'value', owner });
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item, owner, inOutputs);
      return;
    }
    if (typeof value !== 'object' || value === null) return;
    const node = value as Record<string, unknown>;
    const isAssignment = 'assignToReference' in node && 'operator' in node;
    for (const [key, child] of Object.entries(node)) {
      if (key === 'description') continue;
      if (!DIRECT.has(key) || typeof child !== 'string') {
        if (isAssignment && key === 'value' && node['operator'] === 'AssignCount') {
          const counted = (child as { elementReference?: string } | null)?.elementReference;
          if (counted) sites.push({ path: counted, use: 'count', owner });
        } else walk(child, owner, inOutputs || key === 'outputAssignments' || key === 'outputParameters');
        continue;
      }
      const use = TARGETS.has(key) || (key === 'assignToReference' && (inOutputs || node['operator'] === 'Assign')) ? 'target'
        : key === 'leftValueReference' && EMPTY.has(String(node['operator'])) ? 'empty'
        : key === 'collectionReference' && 'nextValueConnector' in node ? 'loop' : 'value';
      sites.push({ path: child, use, owner });
    }
  };
  for (const [list, items] of Object.entries(body)) {
    if (Array.isArray(items)) for (const item of items) walk(item, String((item as { name?: string }).name ?? list), false);
    else walk(items, list, false);
  }
  return sites;
}
