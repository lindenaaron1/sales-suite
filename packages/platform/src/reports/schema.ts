import type { JsonObject } from '../contracts.js';
import { resolvePath, targetsOf, UnknownNameError, type FieldModel, type Model, type ObjectModel } from '../records/model.js';
import { objects, text } from './body.js';
import { ReportError } from './errors.js';

/** One object whose records make rows. The first is the main one; each other one hangs under its parent by a lookup. */
export interface Table {
  /** In front of `$` in a column's name: `Task$Subject`. */
  readonly name: string;
  readonly object: ObjectModel;
  readonly parent: Table | null;
  /** The field of this object that points at the parent. */
  readonly lookup: FieldModel | null;
  /** "With or without": a parent without such records still gives a row. */
  readonly outer: boolean;
}

/** An object the main one looks up to and that belongs to the report type: the lead of a call. */
export interface UpJoin {
  readonly relationship: string;
  readonly object: ObjectModel;
  readonly lookup: FieldModel;
  readonly required: boolean;
}

export interface ResolvedColumn {
  readonly table: Table;
  /** From the table's object, through its lookups. */
  readonly path: string;
  readonly field: FieldModel;
}

/** `Lead` alone, or `Lead$Task.WhoId`: every object and every pair of related objects is a report type by itself. */
const AUTOMATIC = /^(\w+)(?:\$(\w+)\.(\w+))?$/;

/** A report type made ready: which objects give rows, and what each column name means. */
export class ReportSchema {
  readonly tables: readonly Table[];
  readonly ups: readonly UpJoin[];

  /** `unreported`: objects that no report shows, whichever way a report type or a column reaches them. */
  constructor(readonly model: Model, readonly name: string, readonly label: string, readonly body: JsonObject, private readonly unreported: ReadonlySet<string> = new Set()) {
    const base: Table = { name: '', object: this.#object(text(body['baseObject']) ?? ''), parent: null, lookup: null, outer: false };
    const tables = [{ ...base, name: base.object.def.name }];
    this.ups = objects(body['joins']).map((j) => {
      const relationship = text(j['relationship']) ?? '';
      const lookup = tables[0]!.object.byRelationship.get(relationship.toLowerCase());
      if (!lookup) throw this.#broken(`${base.object.def.label} has no lookup named "${relationship}"`);
      const target = text(j['object']) ?? targetsOf(model, lookup)[0]?.def.name ?? '';
      return { relationship, lookup, object: this.#object(target), required: j['required'] !== false };
    });
    const add = (parent: Table, joins: readonly JsonObject[]): void => {
      for (const j of joins) {
        const object = this.#object(text(j['object']) ?? '');
        const lookup = object.byName.get((text(j['field']) ?? '').toLowerCase());
        const points = lookup?.type === 'reference' && targetsOf(model, lookup).includes(parent.object);
        if (!points) throw this.#broken(`"${text(j['field'])}" of ${object.def.label} does not point at ${parent.object.def.label}`);
        const table: Table = { name: text(j['name']) ?? object.def.name, object, parent, lookup, outer: j['outerJoin'] === true || parent.outer };
        if (tables.some((t) => t.name.toLowerCase() === table.name.toLowerCase())) throw this.#broken(`"${table.name}" is in it twice; give one of them another name`);
        tables.push(table);
        add(table, objects(j['join']));
      }
    };
    add(tables[0]!, objects(body['join']));
    this.tables = tables;
  }

  get base(): Table {
    return this.tables[0]!;
  }

  #object(name: string): ObjectModel {
    const found = this.model.find(name);
    if (!found) throw this.#broken(`there is no object named "${name}"`);
    if (!this.mayShow(found)) throw this.#broken(`there are no reports about ${found.def.labelPlural}`);
    return found;
  }

  mayShow(object: ObjectModel): boolean {
    return !this.unreported.has(object.def.name);
  }

  #broken(why: string): ReportError {
    return new ReportError('INVALID', `The report type "${this.label}" can't be used: ${why}.`);
  }

  /**
   * The field a column name means: a path from the main object (`Company`, `Who.Company`), or an object of the report
   * type and a path from there (`Task$Subject`, `Lead$Company`; also `Lead.Company`).
   */
  resolve(name: string): ResolvedColumn {
    const dollar = name.indexOf('$');
    const found = dollar > 0 ? this.#within(name.slice(0, dollar), name.slice(dollar + 1)) : this.#at(this.base, name) ?? this.#dotted(name);
    if (!found) throw new UnknownNameError('INVALID_FIELD', `There is no column "${name}" in the report type "${this.label}".`);
    return found;
  }

  #dotted(name: string): ResolvedColumn | null {
    const dot = name.indexOf('.');
    return dot > 0 ? this.#within(name.slice(0, dot), name.slice(dot + 1)) : null;
  }

  #within(owner: string, path: string): ResolvedColumn | null {
    const wanted = owner.toLowerCase();
    const table = this.tables.find((t) => t.name.toLowerCase() === wanted);
    if (table) return this.#at(table, path);
    const up = this.ups.find((u) => u.object.def.name.toLowerCase() === wanted || u.relationship.toLowerCase() === wanted);
    return up ? this.#at(this.base, `${up.relationship}.${path}`) : null;
  }

  #at(table: Table, path: string): ResolvedColumn | null {
    const field = resolvePath(this.model, table.object, path)?.field;
    const steps = path.split('.');
    if (steps.some((_, i) => i > 0 && !this.mayShow(resolvePath(this.model, table.object, steps.slice(0, i + 1).join('.'))?.object ?? table.object))) return null;
    // `Owner` alone is the lookup, not a field.
    return field && field.name.toLowerCase() === path.slice(path.lastIndexOf('.') + 1).toLowerCase() ? { table, path, field } : null;
  }
}

/** The body of a report type that has no design: an object by itself, or an object with one kind of its related records. */
export function automaticType(model: Model, name: string): { readonly label: string; readonly body: JsonObject } | null {
  const match = AUTOMATIC.exec(name);
  const base = match && model.find(match[1]!);
  if (!match || !base) return null;
  if (!match[2]) return { label: base.def.labelPlural, body: { baseObject: base.def.name } };
  const child = model.find(match[2]);
  if (!child || !base.children.some((c) => c.object === child.def.name && c.field.name.toLowerCase() === match[3]!.toLowerCase())) return null;
  return { label: `${base.def.labelPlural} with ${child.def.labelPlural}`, body: { baseObject: base.def.name, join: { object: child.def.name, field: match[3]! } } };
}
