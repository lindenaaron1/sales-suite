import type { Design, FieldType, JsonObject, RunContext } from '../../contracts.js';
import { inTransaction } from '../../db/database.js';
import { quoted } from '../../db/names.js';
import { DesignError, type AppRemoval, type DeletedDesign, type DesignStore, type ObjectRemoval } from '../../design-store/types.js';
import { checkFormulaErrors, checkSource, type FormulaIssue, type FormulaOptions } from '../formula.js';
import type { Models } from '../models.js';
import type { TxContext } from '../save/pipeline.js';
import { planChange, type ChangePlan } from './applier.js';
import { fieldProblems } from './field-checks.js';
import { keyPrefixesInBin } from './object-bin.js';
import { designsOfNewObject, nextKeyPrefix, type NewObject } from './new-object.js';
import { syncAll } from './sync.js';

export interface NewField {
  readonly object: string;
  /** `Meeting_Room__c` */
  readonly name: string;
  readonly label: string;
  /** The body of a field: `{ type: 'Text', length: 80, … }`, plus `access` per role. */
  readonly body: JsonObject;
  /** Layout names (`Lead.Lead Layout`) that get the field at the end of their first section. */
  readonly addToLayouts?: readonly string[];
  /** For a lookup: page layouts of the object it points to, which then list these records. */
  readonly addRelatedListTo?: readonly string[];
}

export interface SchemaService {
  /** Makes the object with its table, layout, list view, record page and tab. */
  createObject(ctx: RunContext, object: NewObject): Promise<Design>;
  /** What the deletion of an object would do, with how many records go along. */
  previewDeleteObject(ctx: RunContext, object: string): Promise<ObjectRemoval & { readonly records: number }>;
  /** What an app could take along when it is deleted. `records`: how many there are of each object, by its id. */
  previewDeleteApp(ctx: RunContext, app: string): Promise<AppRemoval & { readonly records: Readonly<Record<string, number>> }>;
  createField(ctx: RunContext, field: NewField): Promise<Design>;
  updateField(ctx: RunContext, change: { readonly object: string; readonly name: string; readonly label: string; readonly body: JsonObject; readonly baseVersion: number; readonly confirmDataLoss?: boolean; readonly summary?: string }): Promise<Design>;
  /** What an edit would do to the stored values: refused, a warning to agree to, or nothing. */
  previewFieldChange(ctx: RunContext, change: { readonly object: string; readonly name: string; readonly body: JsonObject }): Promise<ChangePlan>;
  /** Refused with the list of references while something but a layout uses the field. */
  deleteField(ctx: RunContext, object: string, name: string): Promise<DeletedDesign>;
  deletedFields(ctx: RunContext, object?: string): Promise<DeletedDesign[]>;
  undeleteField(ctx: RunContext, id: string): Promise<Design>;
  eraseField(ctx: RunContext, id: string): Promise<void>;
  /** The "Check Syntax" button. An empty list means the formula is right. */
  checkFormula(ctx: RunContext, input: { readonly object: string; readonly formula: string; readonly kind: 'formulaField' | 'validationRule' | 'defaultValue'; readonly resultType: Exclude<FieldType, 'formula' | 'rollup'>; readonly scale?: number; readonly blankAsZero?: boolean; readonly own?: string }): Promise<readonly FormulaIssue[]>;
  /** Makes every missing table, column and index. Safe to run at each start. */
  ensureTables(ctx: RunContext): Promise<void>;
  /** Everything in the designs that would not pass a check: for the end of a seed. */
  problems(ctx: RunContext): Promise<{ readonly design: string; readonly problem: string }[]>;
}

/** A new field for money or percent keeps two decimal places unless the person said otherwise. The design says so, for the page that changes it. */
const withPlaces = (body: JsonObject): JsonObject =>
  (/^(currency|percent)$/i.test(String(body['type'])) && body['formula'] === undefined && body['scale'] === undefined ? { ...body, scale: 2 } : body);

export function createSchemaService(designs: DesignStore, models: Models, options: FormulaOptions): SchemaService {
  const fieldRef = (object: string, name: string) => ({ kind: 'field' as const, name: `${object}.${name}` });
  const recordsOf = async (ctx: RunContext, object: string): Promise<number> =>
    (await ctx.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${quoted((await models.current(ctx)).object(object).table)} WHERE NOT isdeleted`)).rows[0]!.n;

  return {
    createObject: (ctx, input) => inTransaction(ctx.db, async (tx) => {
      // The lock of all design changes, before the look at which key prefix is free: another object may be made at this moment.
      await tx.query('SELECT pg_advisory_xact_lock(4015501)');
      const inTx: RunContext = { ...ctx, db: tx };
      const model = await models.current(inTx);
      if (model.find(input.name)) throw new DesignError('DUPLICATE', `There is already an object named "${input.name}".`);
      const prefix = nextKeyPrefix(new Set([...[...model.objects.values()].map((o) => o.def.keyPrefix), ...(await keyPrefixesInBin(inTx)).keys()]));
      const base = input.name.replace(/__c$/, '');
      let page = `${base}_Record_Page`;
      // Lead__c would get the name of the page that Lead has.
      for (let n = 2; await designs.get(inTx, { kind: 'page', name: page }); n++) page = `${base}_Record_Page_${n}`;
      const [object, ...rest] = designsOfNewObject(input, prefix, page);
      const made = await designs.save(inTx, { ...object!, baseVersion: null, summary: `Created the object ${input.label}` });
      for (const design of rest) await designs.save(inTx, { ...design, baseVersion: null, summary: `Created with the object ${input.label}` });
      return made;
    }, { repeatable: true }),

    previewDeleteObject: async (ctx, name) => {
      const removal = await designs.objectRemoval(ctx, name);
      return { ...removal, records: await recordsOf(ctx, name) };
    },
    previewDeleteApp: async (ctx, name) => {
      const removal = await designs.appRemoval(ctx, name);
      const records: Record<string, number> = {};
      for (const part of removal.parts) if (part.kind === 'object') records[part.id] = await recordsOf(ctx, part.name);
      return { ...removal, records };
    },

    createField: (ctx, input) => inTransaction(ctx.db, async (tx) => {
      const inTx: RunContext = { ...ctx, db: tx };
      const model = await models.current(inTx);
      const object = model.object(input.object);
      if (object.byName.has(input.name.toLowerCase())) throw new DesignError('DUPLICATE', `There is already a field named ${input.name} on ${object.def.label}.`);
      const made = await designs.save(inTx, {
        ...fieldRef(object.def.name, input.name), label: input.label, body: { ...withPlaces(input.body), label: input.label }, baseVersion: null, summary: `Created the field ${input.label}`,
      });
      for (const name of input.addToLayouts ?? []) await addToLayout(inTx, designs, name, input.name, input.label);
      const parents = [input.body['referenceTo'] ?? []].flat().map((p) => String(p).toLowerCase());
      for (const name of input.addRelatedListTo ?? []) {
        if (!parents.includes(name.split('.')[0]!.toLowerCase())) throw new DesignError('INVALID', `${input.label} does not point to the records of the page layout "${name}".`);
        await addRelatedList(inTx, designs, name, { relatedList: `${object.def.name}.${input.name}`, fields: [object.def.nameField] }, object.def.labelPlural);
      }
      return made;
    }, { repeatable: true }),

    updateField: (ctx, { object, name, label, body, ...rest }) => designs.save(ctx, { ...fieldRef(object, name), label, body: { ...body, label }, ...rest }),

    previewFieldChange: async (ctx, { object: objectName, name, body }) => {
      const object = (await models.current(ctx)).object(objectName);
      const before = object.byName.get(name.toLowerCase());
      if (!before?.designId) throw new DesignError('NOT_FOUND', `There is no field ${name} on ${object.def.label}.`);
      return planChange(ctx, object, before, await models.field(ctx, `${objectName}.${name}`, before.label, body), `${objectName}.${name}`, { whereUsed: (c, t) => designs.whereUsed(c as RunContext, t) });
    },

    deleteField: (ctx, object, name) => designs.remove(ctx, fieldRef(object, name)),
    deletedFields: (ctx, object) => designs.bin(ctx, { kind: 'field', object }),
    undeleteField: (ctx, id) => designs.undelete(ctx, id),
    eraseField: (ctx, id) => designs.erase(ctx, id),

    checkFormula: async (ctx, { object, formula, kind, resultType, ...rest }) => {
      const model = await models.current(ctx);
      return checkFormulaErrors(model, model.object(object), formula, options, { kind, type: resultType, blankAsZero: true, ...rest });
    },

    ensureTables: (ctx) => inTransaction(ctx.db, async (tx) => {
      // Two servers may start at once; the same lock as for design changes keeps them apart.
      await tx.query('SELECT pg_advisory_xact_lock(4015501)');
      const inTx = { ...ctx, db: tx } as TxContext;
      await syncAll(inTx, await models.current(inTx));
    }, { repeatable: true }),

    problems: async (ctx) => {
      const model = await models.current(ctx);
      const found: { design: string; problem: string }[] = [];
      const prefixes = new Map<string, string>();
      const bodies = new Map((await designs.list(ctx, { kind: 'field' })).map((d) => [d.name.toLowerCase(), d.body]));
      for (const object of model.objects.values()) {
        const twin = prefixes.get(object.def.keyPrefix);
        if (twin) found.push({ design: object.def.name, problem: `${twin} already uses the key prefix ${object.def.keyPrefix}.` });
        prefixes.set(object.def.keyPrefix, object.def.name);
        for (const field of object.fields) {
          const name = `${object.def.name}.${field.name}`;
          for (const problem of field.system ? [] : fieldProblems(model, object, field, bodies.get(name.toLowerCase()) ?? {}, options)) found.push({ design: name, problem });
        }
        for (const rule of object.rules) {
          for (const problem of checkSource(model, object, rule.formula, options, { kind: 'validationRule', type: 'boolean', blankAsZero: false })) found.push({ design: `${object.def.name}.${rule.name}`, problem });
        }
      }
      return found;
    },
  };
}

async function addRelatedList(ctx: RunContext, designs: DesignStore, layout: string, list: { readonly relatedList: string; readonly fields: string[] }, label: string): Promise<void> {
  const found = await designs.get(ctx, { kind: 'layout', name: layout });
  if (!found) throw new DesignError('NOT_FOUND', `There is no page layout named "${layout}".`);
  const relatedLists = [...(found.body['relatedLists'] as JsonObject[] | null | undefined) ?? [], list];
  await designs.save(ctx, { kind: 'layout', name: found.name, label: found.label, body: { ...found.body, relatedLists }, baseVersion: found.version, summary: `Added the related list ${label}` });
}

async function addToLayout(ctx: RunContext, designs: DesignStore, layout: string, field: string, label: string): Promise<void> {
  const found = await designs.get(ctx, { kind: 'layout', name: layout });
  if (!found) throw new DesignError('NOT_FOUND', `There is no page layout named "${layout}".`);
  const body = structuredClone(found.body);
  const section = (body['layoutSections'] as JsonObject[] | undefined)?.[0];
  const columns = section?.['layoutColumns'] as JsonObject[] | undefined;
  if (!columns?.[0]) throw new DesignError('INVALID', `The page layout "${found.label}" has no section to put the field in.`);
  const items = (column: JsonObject): JsonObject[] => (column['layoutItems'] as JsonObject[] | null) ?? [];
  // The shorter column of the first section.
  const target = columns.reduce((a, b) => (items(b).length < items(a).length ? b : a));
  target['layoutItems'] = [...items(target), { field, behavior: 'Edit', emptySpace: null }];
  await designs.save(ctx, { kind: 'layout', name: found.name, label: found.label, body, baseVersion: found.version, summary: `Added the new field ${label}` });
}

