/** What the report builder offers: the report types, and the fields of one of them. */
import type { Design, FieldDef, JsonObject, RunContext } from '../contracts.js';
import { mayRead } from '../records/access.js';
import { relationshipOf, targetsOf, valueType, type Model, type ObjectModel } from '../records/model.js';
import { objects, text } from './body.js';
import type { ReportCore } from './core.js';
import { ReportError } from './errors.js';
import { isDate } from './fields.js';
import { mayBeSummarized } from './measures.js';
import { NOT_GROUPED } from './plan.js';
import { automaticType, type ReportSchema, type Table } from './schema.js';

export interface ReportTypeInfo {
  readonly name: string;
  readonly label: string;
  readonly category: string;
  readonly description: string | null;
  readonly baseObject: string;
}

export interface ReportFieldInfo {
  /** What a report's columns, filters and groups call it. */
  readonly name: string;
  readonly label: string;
  readonly type: string;
  readonly groupable: boolean;
  readonly summarizable: boolean;
  readonly isDate: boolean;
  readonly picklist?: readonly { readonly value: string; readonly label: string }[];
}

export interface ReportTypeFields {
  readonly name: string;
  readonly label: string;
  readonly baseObject: string;
  readonly sections: readonly { readonly label: string; readonly fields: readonly ReportFieldInfo[] }[];
}

/**
 * The report types made for this program, and those that come by themselves. Those that can't be used (an object is gone)
 * are left out.
 */
export async function reportTypes(core: ReportCore, ctx: RunContext): Promise<ReportTypeInfo[]> {
  const model = await core.options.models.current(ctx);
  const designs = await core.options.designs().listActive(ctx, { kind: 'reportType' }) as readonly Design[];
  const made = designs.flatMap((d) => {
    const body = d.body as JsonObject;
    const base = model.find(text(body['baseObject']) ?? '');
    if (!base || body['deployed'] === false) return [];
    return [{ name: d.name, label: d.label, category: text(body['category']) ?? 'Other Reports', description: text(body['description']), baseObject: base.def.name }];
  });
  const all = [...made, ...automaticTypes(model, designs, core.options.unreported)].sort((a, b) => a.category.localeCompare(b.category, 'en') || a.label.localeCompare(b.label, 'en'));
  if (!core.options.sees) return all;
  // One that is about an object the person doesn't see is not offered.
  const closed = await Promise.all(all.map((type) => core.closedTo(ctx, type.name)));
  return all.filter((_, i) => !closed[i]);
}

/** A custom object alone, and two objects joined by a custom lookup. One that has a design is not offered twice. */
function automaticTypes(model: Model, designs: readonly Design[], unreported: ReadonlySet<string>): ReportTypeInfo[] {
  const covered = new Set(designs.flatMap((d) => {
    const body = d.body as JsonObject;
    const base = text(body['baseObject'])?.toLowerCase();
    const joins = objects(body['join']);
    if (!base || objects(body['joins']).length > 0) return [];
    return joins.length === 0 ? [base] : joins.map((j) => `${base}$${text(j['object'])}.${text(j['field'])}`.toLowerCase());
  }));
  return [...model.objects.values()].filter((o) => !unreported.has(o.def.name) && o.def.name !== 'User').flatMap((base) => {
    const pairs = base.children.filter((c) => c.field.custom && !unreported.has(c.object));
    const names = [...(base.def.custom ? [{ name: base.def.name, by: null }] : []), ...pairs.map((c) => ({ name: `${base.def.name}$${c.object}.${c.field.name}`, by: pairs.filter((p) => p.object === c.object).length > 1 ? c.field.label : null }))];
    return names.flatMap(({ name, by }) => {
      const type = covered.has(name.toLowerCase()) ? null : automaticType(model, name);
      return type ? [{ name, label: by === null ? type.label : `${type.label} (${by})`, category: 'Other Reports', description: null, baseObject: base.def.name }] : [];
    });
  });
}

export async function reportTypeFields(core: ReportCore, ctx: RunContext, name: string): Promise<ReportTypeFields> {
  const schema = await core.schema(ctx, name);
  const { base } = schema;
  const seen = (object: ObjectModel): boolean => core.sees(ctx, object.def.name);
  const sections = schema.tables.flatMap((table) => sectionsOf(schema, ctx, table, table === base ? '' : `${table.name}$`, table.object, seen));
  for (const up of schema.ups) if (seen(up.object)) sections.push(...sectionsOf(schema, ctx, base, `${up.relationship}.`, up.object, seen));
  if (sections.length === 0) throw new ReportError('INVALID', `The report type "${schema.label}" has no fields you may see.`);
  return { name: schema.name, label: schema.label, baseObject: base.object.def.name, sections };
}

/** An object's own fields, then the fields of each record it looks up to, one step away. */
function sectionsOf(schema: ReportSchema, ctx: RunContext, table: Table, prefix: string, object: ObjectModel, seen: (object: ObjectModel) => boolean): ReportTypeFields['sections'] {
  const visible = (o: ObjectModel): FieldDef[] => o.fields.filter((f) => mayRead(ctx, f));
  const isUp = prefix.endsWith('.');
  const upNames = new Set(isUp || table !== schema.base ? [] : schema.ups.map((u) => u.relationship.toLowerCase()));
  const own = { label: object.def.label, fields: visible(object).map((f) => info(f, `${prefix}${f.name}`)) };
  const others = visible(object).flatMap((lookup) => {
    const relationship = relationshipOf(lookup);
    const target = targetsOf(schema.model, lookup)[0];
    if (!relationship || !target || !schema.mayShow(target) || !seen(target) || upNames.has(relationship.toLowerCase())) return [];
    return [{ label: `${object.def.label}: ${lookup.label}`, fields: visible(target).map((f) => info(f, `${prefix}${relationship}.${f.name}`)) }];
  });
  return [own, ...others].filter((s) => s.fields.length > 0);
}

function info(field: FieldDef, name: string): ReportFieldInfo {
  const type = valueType(field);
  return {
    name, label: field.label, type, groupable: !NOT_GROUPED.has(type), summarizable: mayBeSummarized(field), isDate: isDate(field),
    ...(field.picklist && { picklist: field.picklist.map(({ value, label }) => ({ value, label })) }),
  };
}
