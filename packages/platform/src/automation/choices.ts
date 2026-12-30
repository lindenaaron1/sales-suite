import type { FieldValue } from '../contracts.js';
import type { FlowScreenField } from './metadata.js';
import { limitOf } from './advance.js';
import { plain, queryFor, sortOf } from './ops.js';
import type { Scope } from './scope.js';
import { isRecord, type FlowRecord } from './types.js';
import { showValue } from './scope.js';

export interface ScreenChoice {
  /** The choice, or the choice set it comes from. */
  readonly name: string;
  readonly value: FieldValue;
  readonly label: string;
  /** Of a record choice set. */
  readonly record?: FlowRecord;
}

/** The choices of one component, in order. Record choice sets are read from the database each time. */
export async function choicesOf(scope: Scope, field: FlowScreenField): Promise<ScreenChoice[]> {
  const out: ScreenChoice[] = [];
  for (const name of field.choiceReferences ?? []) {
    const resource = scope.program.resources.get(name);
    if (resource?.kind === 'choices') {
      out.push({ name, value: plain(scope.value(name)), label: scope.text(resource.node.choiceText) });
    } else if (resource?.kind === 'dynamicChoiceSets') out.push(...await setChoices(scope, name));
  }
  return out;
}

async function setChoices(scope: Scope, name: string): Promise<ScreenChoice[]> {
  const resource = scope.program.resources.get(name);
  if (resource?.kind !== 'dynamicChoiceSets') return [];
  const { node } = resource;
  const { catalog } = scope.program.deps;
  if (node.picklistField) {
    const values = (catalog.field(node.picklistObject ?? '', node.picklistField)?.picklist ?? []).filter((p) => p.active !== false);
    const sorted = node.sortOrder ? [...values].sort((a, b) => a.label.localeCompare(b.label) * (node.sortOrder === 'Desc' ? -1 : 1)) : values;
    return sorted.map((p) => ({ name, value: p.value, label: p.label }));
  }
  const labelField = node.displayField ?? 'Name';
  const valueField = node.valueField ?? 'Id';
  const read = (record: FlowRecord): ScreenChoice => {
    const type = catalog.path(record.object, labelField.split('.'))?.field.type;
    return {
      name, record, value: record.values[valueField] ?? null,
      label: showValue(record.values[labelField] ?? null, type === 'formula' || type === 'rollup' ? 'string' : type ?? 'string', scope.timeZone),
    };
  };
  if (node.collectionReference) {
    const items = scope.value(node.collectionReference);
    return Array.isArray(items) ? items.flatMap((i) => (isRecord(i) ? [read(i)] : [{ name, value: plain(i), label: String(plain(i) ?? '') }])) : [];
  }
  const fields = [...new Set(['Id', labelField, valueField, ...(node.outputAssignments ?? []).map((o) => o.field!)])];
  const spec = queryFor(scope, node.object!, fields, node.filters, node.filterLogic, sortOf(node.sortField, node.sortOrder), limitOf(scope, node.limit ?? null) ?? 200);
  const { records } = await scope.run.deps.records.query(scope.run.system, spec);
  return records.map((r) => read({ object: r.object, values: { ...r.values, Id: r.id } }));
}
