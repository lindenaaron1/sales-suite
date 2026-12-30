import { SAID } from '../../api.js';
import type { FieldType, Json, JsonObject, RunContext, SaveHook, UserContext } from '../../contracts.js';
import { BIN_FIELD, dbName, quoted, tableName } from '../../db/names.js';
import { comparedKind } from '../../field-rules.js';
import { sameJson } from '../../design-store/diff.js';
import { DesignError, useName, type AppliedChange, type DesignApplier, type ObjectHook, type UseTarget, type DesignUse } from '../../design-store/types.js';
import { checkSource, type FormulaOptions } from '../formula.js';
import { keyPrefixIn } from '../model-build.js';
import { isNumber, targetsOf, valueType, type FieldModel, type Model, type ObjectModel } from '../model.js';
import { uniqueKeySql } from '../save/checks.js';
import { EMAIL } from '../save/coerce.js';
import type { TxContext } from '../save/pipeline.js';
import { sequenceName } from '../save/write.js';
import { columnsOf } from './columns.js';
import { apiNameProblem, fieldProblems } from './field-checks.js';
import { dropIndexesOn } from './indexes.js';
import { eraseTable, hideRecords, keyPrefixesInBin, lookupIsBack, showRecords } from './object-bin.js';
import { criteriaProblems } from './lookup-filter-checks.js';
import { numberExisting, refreshSearch, syncAll, syncObject, tableColumns } from './sync.js';
import { conversion, lengthOf, typeChange } from './type-change.js';

export interface ApplierDeps extends FormulaOptions {
  /** The model as this transaction sees it. */
  model(ctx: Pick<RunContext, 'db'>): Promise<Model>;
  /** One field design on its own, for the version before a change. */
  field(ctx: Pick<RunContext, 'db'>, name: string, label: string, body: JsonObject): Promise<FieldModel>;
  whereUsed(ctx: Pick<RunContext, 'db'>, target: UseTarget): Promise<DesignUse[]>;
  readonly hooks: readonly SaveHook[];
  readonly objectHook: ObjectHook | null;
  /**
   * Who may change through a field who sees what: the roles it is hidden from or locked for, and whether the records of an
   * object that has records go by another record. Everybody who may change the field when absent.
   */
  readonly setsAccess?: (user: UserContext) => boolean;
}

/** A master-detail field decides who sees the records of its object. Where there are records already, that is not for everybody who may build. */
async function refuseNewMaster(ctx: TxContext, object: ObjectModel, field: FieldModel, change: AppliedChange, deps: ApplierDeps): Promise<void> {
  if (change.seeding || deps.setsAccess?.(ctx.user) !== false || !object.def.custom || field.masterDetail !== true) return;
  const before = change.action === 'update' ? await deps.field(ctx, change.name, '', change.before!) : null;
  const targets = (of: FieldModel): string => [...of.referenceTo ?? []].map((name) => name.toLowerCase()).sort().join();
  if (before?.masterDetail === true && targets(before) === targets(field)) return;
  const { rows } = await ctx.db.query(`SELECT 1 FROM ${quoted(object.table)} LIMIT 1`);
  if (rows.length > 0) throw new DesignError('NOT_ALLOWED', 'Only an admin can make the records of this object go by another record.');
}

/** The name a deleted field's column waits under until it is undeleted or erased. */
function binColumn(designId: string, index: number): string {
  return `deleted_${designId}_${index}`;
}

/** How many records have a value in a field that lies in the recycle bin. A checkbox has one when it is checked. */
export async function valuesInBin(ctx: Pick<RunContext, 'db'>, object: string, designId: string): Promise<number> {
  const table = tableName(object);
  const there = await tableColumns(ctx, table);
  // A field has two columns at most.
  const columns = [0, 1].map((i) => binColumn(designId, i)).filter((column) => there.has(column));
  if (columns.length === 0) return 0;
  const filled = columns.map((column) => `to_jsonb(${quoted(column)}) NOT IN ('false', '""')`).join(' OR ');
  const { rows } = await ctx.db.query<{ n: number }>(`SELECT count(*) AS n FROM ${quoted(table)} WHERE NOT isdeleted AND (${filled})`);
  return Number(rows[0]!.n);
}

/** So does the sequence of an auto number. It still begins with the name of its table, by which erasing the object finds it. */
const binSequence = (table: string, designId: string): string => quoted(dbName('seq', table, 'deleted', designId));

/** The history of the records, and links that wait for a deleted record, know the field by its name. */
async function moveTraces(ctx: TxContext, object: string, from: string, to: string): Promise<void> {
  for (const table of ['crm_field_history', 'crm_cleared_lookups']) await ctx.db.query(`UPDATE ${table} SET field = $3 WHERE object = $1 AND field = $2`, [object, from, to]);
}

export function createApplier(deps: ApplierDeps): DesignApplier {
  return {
    kinds: ['object', 'field', 'validationRule'],
    async apply(ctx, change) {
      const inTx = ctx as TxContext;
      // A change waits for running queries on its table, and new queries wait for the change. Better to give up soon.
      await ctx.db.query("SET LOCAL lock_timeout = '10s'");
      if (change.seeding && change.action === 'create') return;
      if (change.kind === 'object') await applyObject(inTx, change, deps);
      else if (change.kind === 'field') await applyField(inTx, change, deps);
      else await applyRule(inTx, change, deps);
    },
    async afterSeed(ctx) {
      await syncAll(ctx as TxContext, await deps.model(ctx));
    },
  };
}

/** A field's `access` as it counts: no entry and an empty one are the same. */
function rolesOf(body: JsonObject | null | undefined): JsonObject {
  const access = body?.['access'];
  return access && typeof access === 'object' && !Array.isArray(access) ? access : {};
}

function invalid(problems: readonly string[]): void {
  if (problems.length > 0) throw new DesignError('INVALID', problems.join('\n'), { problems });
}

async function applyObject(ctx: TxContext, change: AppliedChange, deps: ApplierDeps): Promise<void> {
  if (change.action === 'rename' && change.oldName !== change.name) throw new DesignError('INVALID', "An object's API name can't be changed.");
  if (change.action === 'rename') return;
  const model = await deps.model(ctx);
  if (change.action === 'delete' || change.action === 'erase') {
    const gone = { id: change.id, name: change.name, keyPrefix: keyPrefixIn(change.before!) };
    return change.action === 'delete' ? hideRecords(ctx, model, gone) : eraseTable(ctx, model, gone, deps.hooks, deps.objectHook);
  }
  const object = model.object(change.name);
  const problems: string[] = [];
  // Only the build makes standard objects, and its designs are not checked here.
  if (object.def.custom || change.action === 'create') problems.push(...[apiNameProblem(change.name, '__c')].filter((p) => p !== null));
  if (!/^[A-Za-z0-9]{3}$/.test(object.def.keyPrefix)) problems.push('The key prefix has three letters or digits.');
  const twin = [...model.objects.values()].find((o) => o !== object && o.def.keyPrefix === object.def.keyPrefix);
  const taken = twin?.def.label ?? (await keyPrefixesInBin(ctx)).get(object.def.keyPrefix);
  if (taken) problems.push(`${taken} already uses the key prefix ${object.def.keyPrefix}.`);
  if (change.action === 'update') {
    if (change.before!['keyPrefix'] !== change.after!['keyPrefix']) problems.push("An object's key prefix can't be changed: its records have it in their ids.");
    // Who reaches a record goes by its owner. An object that lost its owners later would open every record of it to everybody.
    if ((change.before!['hasOwner'] !== false) !== (change.after!['hasOwner'] !== false)) problems.push("Whether records have an owner can't be changed any more.");
    const kindOf = (body: JsonObject): unknown => (body['nameField'] as JsonObject | undefined)?.['type'] ?? 'Text';
    if (kindOf(change.before!) !== kindOf(change.after!)) problems.push("The record name can't change between text and auto number.");
  }
  invalid(problems);
  await syncObject(ctx, object);
  if (change.action === 'undelete') await showRecords(ctx, model, object, change.id);
}

async function applyRule(ctx: TxContext, change: AppliedChange, deps: ApplierDeps): Promise<void> {
  if (change.seeding || !change.after || change.action === 'rename') return;
  const model = await deps.model(ctx);
  const object = model.object(change.name.split('.')[0]!);
  const text = (key: string): string => (typeof change.after![key] === 'string' ? (change.after![key] as string).trim() : '');
  const problems = checkSource(model, object, text('errorConditionFormula'), deps, { kind: 'validationRule', type: 'boolean', blankAsZero: false });
  if (text('errorMessage') === '') problems.push('Enter the error message.');
  const place = text('errorDisplayField');
  if (place !== '' && !object.byName.has(place.toLowerCase())) problems.push(`There is no field "${place}" to show the error at.`);
  invalid(problems);
}

async function applyField(ctx: TxContext, change: AppliedChange, deps: ApplierDeps): Promise<void> {
  const [objectName, name] = change.name.split('.') as [string, string | undefined];
  if (!name) throw new DesignError('INVALID', 'A field is named after its object: Lead.Region__c.');
  if (change.action === 'erase') {
    const field = await deps.field(ctx, change.name, '', change.before!);
    const columns = columnsOf(field).map((_, i) => binColumn(change.id, i));
    // Its object may be in the bin, and then it is not in the model.
    for (const column of columns) await ctx.db.query(`ALTER TABLE IF EXISTS ${quoted(tableName(objectName))} DROP COLUMN IF EXISTS ${quoted(column)}`);
    await ctx.db.query(`DROP SEQUENCE IF EXISTS ${binSequence(tableName(objectName), change.id)}`);
    for (const kept of ['crm_field_history', 'crm_cleared_lookups']) await ctx.db.query(`DELETE FROM ${kept} WHERE object = $1 AND field = $2`, [objectName, BIN_FIELD + change.id]);
    return;
  }
  const model = await deps.model(ctx);
  const object = model.find(objectName);
  if (!object) throw new DesignError('NOT_FOUND', `There is no object named "${objectName}".`);
  const table = quoted(object.table);

  if (change.action === 'delete') {
    const field = await deps.field(ctx, change.name, '', change.before!);
    if (!field.custom) throw new DesignError('INVALID', "A standard field can't be deleted.");
    const columns = columnsOf(field);
    await dropIndexesOn(ctx.db, object.table, columns.map((c) => c.name));
    for (const [i, column] of columns.entries()) await ctx.db.query(`ALTER TABLE ${table} RENAME COLUMN ${quoted(column.name)} TO ${quoted(binColumn(change.id, i))}`);
    if (field.type === 'autonumber') await ctx.db.query(`ALTER SEQUENCE IF EXISTS ${quoted(sequenceName(object, field))} RENAME TO ${binSequence(object.table, change.id)}`);
    await moveTraces(ctx, object.def.name, field.name, BIN_FIELD + change.id);
    // The values stay in the bin, but nobody finds a record by them any more.
    if (columns.length > 0) await refreshSearch(ctx, object);
    return;
  }

  const field = object.byName.get(name.toLowerCase())!;
  if (change.action === 'rename') {
    await renameField(ctx, object, field, change, deps);
    return;
  }
  if (change.action === 'undelete') {
    await refuseNewMaster(ctx, object, field, change, deps);
    invalid(fieldProblems(model, object, field, change.after!, deps));
    for (const [i, column] of columnsOf(field).entries()) await ctx.db.query(`ALTER TABLE ${table} RENAME COLUMN ${quoted(binColumn(change.id, i))} TO ${quoted(column.name)}`);
    if (field.type === 'autonumber') await ctx.db.query(`ALTER SEQUENCE IF EXISTS ${binSequence(object.table, change.id)} RENAME TO ${quoted(sequenceName(object, field))}`);
    await fillCheckboxes(ctx, object, field);
    // While the field was in the bin nothing kept its values apart: a deleted record may have come back.
    if (field.unique) await refuseDuplicates(ctx, object, field);
    await syncObject(ctx, object);
    await moveTraces(ctx, object.def.name, BIN_FIELD + change.id, field.name);
    if (field.type === 'reference' && field.column) await lookupIsBack(ctx, model, object, field);
    // Records that were made in the meantime have no number yet.
    if (field.type === 'autonumber') await numberExisting(ctx, object, field);
    if (columnsOf(field).length > 0) await refreshSearch(ctx, object);
    return;
  }

  if (change.action === 'create' && !field.custom) throw new DesignError('INVALID', 'The API name of a new field ends with __c.');
  if (!change.seeding && deps.setsAccess?.(ctx.user) === false && !sameJson(rolesOf(change.before), rolesOf(change.after))) {
    throw new DesignError('NOT_ALLOWED', 'Only an admin can change which roles a field is hidden from or locked for.');
  }
  await refuseNewMaster(ctx, object, field, change, deps);
  if (!change.seeding) invalid(fieldProblems(model, object, field, change.after!, deps));
  if (change.action === 'update') {
    const before = await deps.field(ctx, change.name, '', change.before!);
    await changeField(ctx, object, before, field, change, deps);
    if (!change.seeding) await checkUsers(ctx, model, before, field, change.name, deps);
  }
  // The name is free, so a sequence of this name is left over from a field that is gone.
  if (change.action === 'create' && field.type === 'autonumber') await ctx.db.query(`DROP SEQUENCE IF EXISTS ${quoted(sequenceName(object, field))}`);
  if (change.action === 'update' && field.unique) await refuseDuplicates(ctx, object, field);
  await syncObject(ctx, object);
}

async function renameField(ctx: TxContext, object: ObjectModel, field: FieldModel, change: AppliedChange, deps: ApplierDeps): Promise<void> {
  if (change.oldName === change.name) return;
  if (!field.custom) throw new DesignError('INVALID', "A standard field can't get another API name.");
  if (change.oldName!.split('.')[0] !== object.def.name) throw new DesignError('INVALID', "A field can't move to another object.");
  invalid([apiNameProblem(field.name, '__c')].filter((p) => p !== null));
  const before = await deps.field(ctx, change.oldName!, '', change.before!);
  const [old, now] = [columnsOf(before), columnsOf(field)];
  await dropIndexesOn(ctx.db, object.table, old.map((c) => c.name));
  for (const [i, column] of old.entries()) {
    if (column.name !== now[i]!.name) await ctx.db.query(`ALTER TABLE ${quoted(object.table)} RENAME COLUMN ${quoted(column.name)} TO ${quoted(now[i]!.name)}`);
  }
  if (field.type === 'autonumber' && sequenceName(object, before) !== sequenceName(object, field)) {
    await ctx.db.query(`DROP SEQUENCE IF EXISTS ${quoted(sequenceName(object, field))}`);
    await ctx.db.query(`ALTER SEQUENCE ${quoted(sequenceName(object, before))} RENAME TO ${quoted(sequenceName(object, field))}`);
  }
  await moveTraces(ctx, object.def.name, before.name, field.name);
  await deps.objectHook?.fieldRenamed?.(ctx, { object: object.def.name, from: before.name, to: field.name });
  await syncObject(ctx, object);
}

/** Changes the stored values to fit the new definition, after a warning that was accepted when some would be lost. */
async function changeField(ctx: TxContext, object: ObjectModel, before: FieldModel, after: FieldModel, change: AppliedChange, deps: ApplierDeps): Promise<void> {
  const plan = await planChange(ctx, object, before, after, change.name, deps);
  if (plan.refused) throw new DesignError('INVALID', plan.refused);
  const agreed = ctx.user.through === 'AI' && plan.touched > 0;
  if (agreed) mustAgree(ctx, { what: ['field', change.id, change.before, change.after, plan.warning!], text: [
    `Your AI wants to change the field "${inQuestion(before.label || String(change.before!['label'] ?? ''))}" (${change.name}).`,
    `Now it is: ${kindOf(before)}. Then it would be: ${kindOf(after)}.`, onOneLine(plan.warning!, 1000),
  ].join('\n') }, plan.warning!);
  if (plan.warning && !agreed && !change.confirmDataLoss) throw new DesignError('NEEDS_CONFIRMATION', plan.warning);
  if (plan.lost > 0 && before.type === 'reference') await ctx.db.query(`DELETE ${WAITING}`, [object.def.name, before.name]);
  if (before.type === 'autonumber' && after.type !== 'autonumber') await ctx.db.query(`DROP SEQUENCE IF EXISTS ${quoted(sequenceName(object, before))}`);
  const [old, now] = [columnsOf(before)[0], columnsOf(after)[0]];
  if (!old || !now || !plan.sql) return;
  const [table, column] = [quoted(object.table), quoted(old.name)];
  await dropIndexesOn(ctx.db, object.table, [old.name]);
  if (old.type === 'boolean' && now.type !== 'boolean') await ctx.db.query(`ALTER TABLE ${table} ALTER COLUMN ${column} DROP DEFAULT, ALTER COLUMN ${column} DROP NOT NULL`);
  if (old.type === now.type) await ctx.db.query(`UPDATE ${table} SET ${column} = ${plan.sql} WHERE ${column} IS DISTINCT FROM (${plan.sql})`);
  else await ctx.db.query(`ALTER TABLE ${table} ALTER COLUMN ${column} TYPE ${now.type} USING (${plan.sql})`);
  if (now.type === 'boolean') await fillCheckboxes(ctx, object, after);
  if (after.type === 'autonumber') {
    // Numbering goes on after the highest number that the texts end with.
    await ctx.db.query(`CREATE SEQUENCE IF NOT EXISTS ${quoted(sequenceName(object, after))} MINVALUE 0`);
    await ctx.db.query(`SELECT setval($1::regclass, GREATEST(1, (SELECT max(substring(${column} from '([0-9]{1,15})[^0-9]*$')::bigint) FROM ${table})))`, [quoted(sequenceName(object, after))]);
    await numberExisting(ctx, object, after);
  }
  await refreshSearch(ctx, object);
}

async function fillCheckboxes(ctx: TxContext, object: ObjectModel, field: FieldModel): Promise<void> {
  if (field.type !== 'boolean') return;
  const column = quoted(field.column!);
  await ctx.db.query(`UPDATE ${quoted(object.table)} SET ${column} = false WHERE ${column} IS NULL`);
  await ctx.db.query(`ALTER TABLE ${quoted(object.table)} ALTER COLUMN ${column} SET DEFAULT false, ALTER COLUMN ${column} SET NOT NULL`);
}

/** A name that can come from an AI program, in a question to the person: on one line, not too long, and with nothing in it that changes how the rest reads, such as the end of a quotation. */
export const inQuestion = (text: string, most = 60): string => onOneLine(text.replace(QUOTES, "'"), most);
/** Every quotation mark, and the signs that look like one. */
const QUOTES = /["\p{Pi}\p{Pf}‚„‹›〝〞〟「」『』＂″‶ʺ˝״]|''+|``+|´´+/gu;

function onOneLine(text: string, most: number): string {
  const letters = [...text.replace(/[\p{C}\p{Z}]+/gu, ' ').trim()];
  return letters.length > most ? `${letters.slice(0, most).join('').trimEnd()}…` : letters.join('');
}

/** What an AI program does only after its person's yes to exactly this. */
export function mustAgree({ askPerson }: Pick<RunContext, 'askPerson'>, ask: { readonly what: Json; readonly text: string }, told: string): void {
  const said = askPerson?.(ask);
  if (said !== 'yes') throw new DesignError('NOT_ALLOWED', `${told} ${said === undefined ? SAID.aiCant : said === 'no' ? SAID.aiNo : SAID.aiWaits}`);
}

/** The links of a lookup whose records are in the recycle bin. */
const WAITING = 'FROM crm_cleared_lookups WHERE object = $1 AND field = $2';

export interface ChangePlan {
  readonly refused?: string;
  /** Shown before the change is made; the person must agree to it. */
  readonly warning?: string;
  /** How many records would lose their value or part of it, also only its formatting. */
  readonly lost: number;
  /** Those, and the records without a value that would get one. */
  readonly touched: number;
  readonly sql?: string;
}
type Planned = Omit<ChangePlan, 'touched'> & { readonly touched?: number };

/** What a new definition would do to the stored values, without doing it. */
export async function planChange(...asked: Parameters<typeof planned>): Promise<ChangePlan> {
  const plan = await planned(...asked);
  return { ...plan, touched: plan.touched ?? plan.lost };
}

async function planned(ctx: Pick<RunContext, 'db' | 'user'>, object: ObjectModel, before: FieldModel, after: FieldModel, name: string, deps: Pick<ApplierDeps, 'whereUsed'>): Promise<Planned> {
  if (before.usedByProgram && before.type !== after.type) return { refused: before.usedByProgram, lost: 0 };
  const possible = typeChange(before.type, after.type);
  if (!possible.allowed) return { refused: possible.reason, lost: 0 };
  const targets = new Set((after.referenceTo ?? []).map((o) => o.toLowerCase()));
  const lostTarget = before.custom && before.type === 'reference' && (before.referenceTo ?? []).some((o) => !targets.has(o.toLowerCase()));
  if (before.type !== after.type || lostTarget) {
    if (!before.custom) return { refused: "A standard field's type can't be changed.", lost: 0 };
    const users = (await deps.whereUsed(ctx, { kind: 'field', name })).filter((u) => ['field', 'validationRule', 'flow'].includes(u.kind));
    if (users.length > 0) return { refused: `${lostTarget ? 'The object it is related to' : 'The type'} can't be changed while the field is used in: ${users.map((u) => useName(u)).join(', ')}.`, lost: 0 };
  }
  const column = columnsOf(before)[0];
  const has = column !== undefined && (await tableColumns(ctx, object.table)).has(column.name);
  if (lostTarget && has) {
    const { rows } = await ctx.db.query<{ n: number }>(`SELECT count(*) AS n FROM ${quoted(object.table)} WHERE ${quoted(column.name)} IS NOT NULL`);
    const filled = Number(rows[0]!.n);
    if (filled > 0) return { refused: `The object it is related to can't be changed: ${filled.toLocaleString('en-US')} ${filled === 1 ? 'record has' : 'records have'} a value in this field. Make a new lookup for the other object.`, lost: 0 };
    const { rows: [waiting] } = await ctx.db.query<{ n: number }>(`SELECT count(*) AS n ${WAITING}`, [object.def.name, before.name]);
    const links = Number(waiting!.n);
    // The AI may not lose them either.
    if (links > 0) return { lost: links, warning: `${links.toLocaleString('en-US')} ${links === 1 ? 'record had a value in this field that is' : 'records had values in this field that are'} in the recycle bin now. ${links === 1 ? "It won't" : "They won't"} come back into this field.` };
  }
  const others = before.type === after.type ? null : await otherUsers(ctx, before, after, name, deps);
  const shown = [has && after.type === 'email' && before.type !== 'email' ? await noAddresses(ctx, object, quoted(column.name)) : null, others].filter(Boolean).join(' ') || null;
  const plan = column && columnsOf(after).length > 0 ? conversion(before, after, quoted(column.name), ctx.user.timeZone) : null;
  if (!plan || !has) return { lost: 0, ...(shown && { warning: shown }) };
  const numbered = after.type === 'autonumber' && before.type !== 'autonumber' ? `${quoted(column.name)} IS NULL` : 'false';
  const { rows: [counted] } = await ctx.db.query<{ cut: number; formatted: number; numbered: number }>(
    `SELECT count(*) FILTER (WHERE ${plan.lost}) AS cut, count(*) FILTER (WHERE ${plan.formatting ?? 'false'} AND (${plan.lost}) IS NOT TRUE) AS formatted, count(*) FILTER (WHERE ${numbered}) AS numbered FROM ${quoted(object.table)}`);
  const [cut, formatted, empty] = [Number(counted!.cut), Number(counted!.formatted), Number(counted!.numbered)];
  const what = before.type === after.type ? 'the new size' : `the type "${label(after.type)}"`;
  const some = (n: number, one: string, more: string): string => `${n.toLocaleString('en-US')} ${n === 1 ? `record ${one}` : `records ${more}`}`;
  const said = [
    ...(cut > 0 ? [`${some(cut, 'has a value', 'have values')} that ${what} can't hold. ${cut === 1 ? 'It' : 'They'} would be lost or cut.`] : []),
    ...(formatted > 0 ? [`${some(formatted, 'would lose', 'would lose')} bold text, the addresses of links or other formatting. The words stay.`] : []),
    ...(empty > 0 ? [`${some(empty, 'without a value gets', 'without a value get')} a number.`] : []),
    ...(possible.warn && cut + formatted === 0 ? [`Changing a field to ${what} may lose data. No value stored today would be lost.`] : []), ...(shown ? [shown] : []),
  ];
  return { lost: cut + formatted, touched: cut + formatted + empty, sql: plan.sql, ...(said.length > 0 && { warning: said.join(' ') }) };
}

/** A text that is no e-mail address is not lost, but nobody can write to it. */
async function noAddresses(ctx: Pick<RunContext, 'db'>, object: ObjectModel, column: string): Promise<string | null> {
  const { rows } = await ctx.db.query<{ n: number }>(`SELECT count(*) AS n FROM ${quoted(object.table)} WHERE ${column} <> '' AND ${column} !~ $1`, [EMAIL.source]);
  const n = Number(rows[0]!.n);
  return n === 0 ? null : `${n.toLocaleString('en-US')} ${n === 1 ? 'record has a text that is' : 'records have texts that are'} no e-mail address. ${n === 1 ? 'It stays as it is.' : 'They stay as they are.'}`;
}

/** Lists, reports and dashboards that compare, sort or add up the field: with another kind of values they show something else, or nothing. */
async function otherUsers(ctx: Pick<RunContext, 'db'>, before: FieldModel, after: FieldModel, name: string, deps: Pick<ApplierDeps, 'whereUsed'>): Promise<string | null> {
  if (comparedKind(valueType(before)) === comparedKind(valueType(after))) return null;
  const uses = (await deps.whereUsed(ctx, { kind: 'field', name })).filter((u) => (u.kind === 'listView' ? u.places.some((p) => /^(Filters|Sort)/i.test(p)) : u.kind === 'report' || u.kind === 'dashboard'));
  return uses.length === 0 ? null : `Check these afterwards, because their filters, order and sums were made for the old type: ${uses.map((u) => `"${inQuestion(u.label)}"`).join(', ')}.`;
}

/** The type of a field and what fits into it, such as `Text Area (Long), 5,000 letters`. */
function kindOf(field: FieldModel): string {
  const { type, precision = 18, scale = 0, referenceTo = [] } = field;
  if (type === 'reference') return `Lookup to ${referenceTo.join(', ')}`;
  if (isNumber(field)) return `${label(type)}, ${precision - scale} digits and ${scale} decimals`;
  return ['string', 'longtextarea', 'richtext', 'textarea'].includes(type) ? `${label(type)}, ${lengthOf(field).toLocaleString('en-US')} letters` : label(type);
}

function label(type: FieldType): string {
  const names: Partial<Record<FieldType, string>> = { double: 'Number', boolean: 'Checkbox', string: 'Text', datetime: 'Date/Time', textarea: 'Text Area', longtextarea: 'Text Area (Long)', richtext: 'Text Area (Rich)', multipicklist: 'Picklist (Multi-Select)', autonumber: 'Auto Number', url: 'URL' };
  return names[type] ?? type.charAt(0).toUpperCase() + type.slice(1);
}

async function refuseDuplicates(ctx: TxContext, object: ObjectModel, field: FieldModel): Promise<void> {
  const key = uniqueKeySql(field, quoted(field.column!));
  const { rows } = await ctx.db.query<{ example: unknown; records: number; twice: number }>(
    `SELECT min(${quoted(field.column!)}) AS example, count(*) AS records, count(*) OVER () AS twice FROM ${quoted(object.table)}
     WHERE ${key} IS NOT NULL AND NOT isdeleted GROUP BY ${key} HAVING count(*) > 1 ORDER BY count(*) DESC, 1 LIMIT 1`);
  const [found] = rows;
  if (!found) return;
  const others = Number(found.twice) - 1;
  // An AI program that builds gets no value of a record, not even as an example.
  const same = ctx.user.through === 'AI' ? 'share a value' : `have the value "${String(found.example)}"`;
  throw new DesignError('INVALID', `${field.label} can't be unique: ${found.records} records ${same}${
    others > 0 ? `, and ${others.toLocaleString('en-US')} other ${others === 1 ? 'value is' : 'values are'} on more than one record too` : ''}. Change them first.`);
}

/** A formula, a rule or a lookup filter that uses the field must still work after the field became something else. */
async function checkUsers(ctx: TxContext, model: Model, before: FieldModel, after: FieldModel, name: string, deps: ApplierDeps): Promise<void> {
  if (before.type === after.type && before.resultType === after.resultType) return;
  const problems: string[] = [];
  for (const use of await deps.whereUsed(ctx, { kind: 'field', name })) {
    const object = model.find(use.name.split('.')[0]!);
    if (!object) continue;
    const part = use.name.slice(use.name.indexOf('.') + 1);
    const field = use.kind === 'field' ? object.byName.get(part.toLowerCase()) : undefined;
    const rule = use.kind === 'validationRule' ? object.rules.find((r) => r.name === part) : undefined;
    const target = field?.lookupFilter && targetsOf(model, field)[0];
    const errors = target ? criteriaProblems(model, object, target, field.lookupFilter!) : field?.type === 'formula' ? checkSource(model, object, field.formula ?? '', deps, { kind: 'formulaField', type: field.resultType!, blankAsZero: field.blankAsZero ?? false, own: field.name })
      : rule ? checkSource(model, object, rule.formula, deps, { kind: 'validationRule', type: 'boolean', blankAsZero: false }) : [];
    if (errors.length > 0) problems.push(`${useName(use)} would stop working: ${errors[0]}`);
  }
  invalid(problems);
}
