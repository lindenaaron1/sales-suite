import type { UserContext } from '../contracts.js';
import { isHiddenFrom } from '../records/access.js';
import type { FlowScreenField, FlowValueRef } from './metadata.js';
import type { Program } from './program.js';
import { mergePaths } from './references.js';
import { isRecord, type FlowValue } from './types.js';

/** An automation reads for the system. What its screens send to the browser is only what the person may see. */

const pathsOf = (ref: FlowValueRef | null | undefined): readonly string[] =>
  (ref?.elementReference ? [ref.elementReference] : typeof ref?.stringValue === 'string' ? mergePaths(ref.stringValue) : []);

/** The component holds a field that is hidden from the person, so it isn't drawn. What it holds stays as it is. */
export function isConcealed(field: FlowScreenField, program: Program, user: UserContext): boolean {
  const { catalog } = program.deps;
  const paths = [
    ...(field.objectFieldReference ? [field.objectFieldReference] : []), ...pathsOf(field.defaultValue), ...(field.inputParameters ?? []).flatMap((p) => pathsOf(p.value)),
  ];
  const held = paths.map((path) => program.resolve(path)?.field);
  const offered = (field.choiceReferences ?? []).flatMap((name) => {
    const set = program.resources.get(name);
    if (set?.kind !== 'dynamicChoiceSets' || set.node.picklistField) return [];
    const object = set.node.object ?? (set.node.collectionReference ? program.typeOf(set.node.collectionReference).object : null);
    return object ? [set.node.displayField ?? 'Name', set.node.valueField ?? 'Id'].map((path) => catalog.path(object, path.split('.'))?.field) : [];
  });
  return [...held, ...offered].some((f) => f && isHiddenFrom(user, f));
}

/** The records in a value without the fields that are hidden from the person. */
export function withoutHidden(value: FlowValue, program: Program, user: UserContext): FlowValue {
  if (Array.isArray(value)) return value.map((v) => withoutHidden(v, program, user));
  if (!isRecord(value)) return value;
  const seen = Object.entries(value.values).filter(([path]) => {
    const field = program.deps.catalog.path(value.object, path.split('.'))?.field;
    return !field || !isHiddenFrom(user, field);
  });
  return { object: value.object, values: Object.fromEntries(seen) };
}
