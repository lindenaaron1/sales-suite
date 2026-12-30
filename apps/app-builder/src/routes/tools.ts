import { DesignError, SaveError, type FieldType, type RecordValues, type RunContext } from '@sales-suite/platform';
import type { FormulaCheck, ObjectDeleteCheck } from '@sales-suite/platform/api';
import { FlowError, shapeProblems, type FlowBody, type FlowValue } from '@sales-suite/platform/automation';
import { FUNCTION_CATALOG, SYNTAX_OK } from '@sales-suite/platform/formula';
import { analyzePage, readPage } from '@sales-suite/platform/page-engine';
import type { BuilderDeps } from '../deps.js';
import { BadInput, type Input } from '../http/input.js';
import { notFound, Refusal, type ApiCall, type ApiRoute } from '../http/route.js';
import { analysisContext } from '../live-checks.js';
import { pageProblems } from '../problems.js';
import { forPeople, usesOf } from '../uses.js';

const RESULT_TYPES = [
  'boolean', 'currency', 'date', 'datetime', 'double', 'int', 'percent', 'string', 'time', 'picklist', 'textarea', 'longtextarea', 'email', 'phone', 'url', 'multipicklist',
] as const satisfies readonly Exclude<FieldType, 'formula' | 'rollup'>[];

const flowName = (from: Input): string => from.designName('name');
/** The number of the question that the person said yes to. */
export const confirmedIn = (body: Input): number | null => (body.has('confirmed') ? body.int('confirmed', { max: Number.MAX_SAFE_INTEGER }) : null);

/**
 * An AI program tries an automation on values it makes up itself: every change is undone, the records that are there can't be
 * found, and nothing of the person's own record is known.
 */
function onlyMadeUp(ctx: RunContext, body: Input): RunContext {
  const { id } = body.object('record', {});
  if (body.idOrNull('recordId') || id || !body.bool('rollback', true)) throw new Refusal(403, 'An AI program can only try an automation with made-up values, and every change is undone. Give the values of a record instead of its id, and leave out "rollback".');
  // Only what this try itself has made: every other record that can be seen belongs to a transaction that is finished.
  const since = ctx.now.toISOString();
  return { ...ctx, user: { ...ctx.user, values: { Id: ctx.user.id } }, rows: (_object, r) => `${r}.createddate = '${since}'::timestamptz AND pg_xact_status(${r}.xmin::text::xid8) = 'in progress'` };
}

/** Everything on the Builder that is neither a design nor its history: new objects and fields, checks, Debug, health. */
export function toolRoutes(deps: BuilderDeps): readonly ApiRoute[] {
  const { platform, automation } = deps;
  const { designs, schema, records } = platform;

  const draftOf = (body: Input) => (body.has('body') ? { name: flowName(body), label: body.text('label', { fallback: '' }) || flowName(body), version: 0, body: body.object('body') as unknown as FlowBody } : undefined);

  async function check({ ctx, body }: ApiCall): Promise<FormulaCheck> {
    const issues = await schema.checkFormula(ctx, {
      object: body.name('object'), formula: body.text('source', { max: 20_000 }), kind: body.oneOf('kind', ['formulaField', 'validationRule', 'defaultValue'] as const, 'formulaField'),
      resultType: body.oneOf('resultType', RESULT_TYPES), blankAsZero: body.bool('blankAsZero', true), ...(body.has('own') && { own: body.path('own') }),
    });
    const [first] = issues;
    return first ? { ok: false, message: first.message, position: first.start } : { ok: true, message: SYNTAX_OK, position: null };
  }

  async function deleteCheck({ ctx, params }: ApiCall) {
    const [object, name] = [params.name('object'), params.name('name')];
    const field = (await records.describe(object)).fields.find((f) => f.name === name);
    if (!field) throw notFound('This field');
    const uses = await usesOf(deps, ctx, { kind: 'field', name: `${object}.${name}` });
    const blocking = uses.filter((u) => !u.letsGo);
    // Null: an encrypted field can't be filtered, so its values can't be counted.
    const filled = field.type === 'encryptedstring' ? null : field.type === 'formula' || field.type === 'rollup' ? 0 : await records.count(ctx, { object, fields: ['Id'], filters: [field.type === 'boolean' ? { field: name, operator: 'equals', value: true } : { field: name, operator: 'isNull', value: false }] });
    return { canDelete: blocking.length === 0 && field.locked !== true && !field.usedByProgram && field.custom, locked: field.locked === true, uses, recordsWithValue: filled };
  }

  async function analyze({ ctx, body }: ApiCall) {
    const page = readPage(body.all());
    const context = await analysisContext(deps, ctx, page.sobjectType);
    return { ...analyzePage(page, context), problems: await pageProblems(deps, ctx, body.all()) };
  }

  /** An automation with errors may stop anywhere in the engine. Then the first of its errors says why. */
  async function whyItStopped(ctx: RunContext, name: string, flow: { readonly label: string; readonly body: FlowBody }, error: unknown): Promise<unknown> {
    if ([BadInput, Refusal, DesignError, SaveError, FlowError].some((known) => error instanceof known)) return error;
    const shape = shapeProblems(flow.body);
    const wrong = (shape.length > 0 ? shape : await automation.validate(ctx, { name, label: flow.label, version: 0, body: flow.body })).find((p) => p.severity === 'error');
    return wrong ? new BadInput(wrong.message) : error;
  }

  async function debug({ ctx: given, body }: ApiCall) {
    const ctx = given.user.through === 'AI' ? onlyMadeUp(given, body) : given;
    const draft = draftOf(body);
    const [wrong] = draft ? shapeProblems(draft.body) : [];
    if (wrong) throw new BadInput(wrong.message);
    const inputs = body.object('inputs', {}) as { readonly [name: string]: FlowValue };
    const saved = draft ? null : await designs.get<FlowBody>(ctx, { kind: 'flow', name: flowName(body) });
    const flow = draft ?? saved;
    if (!flow) throw notFound('This automation');
    // Without a version the active one runs, and the newest of an automation that is switched off.
    const version = body.has('version') ? body.int('version', { min: 1 }) : saved && saved.activeVersion === null ? saved.version : null;
    const request = { ...(version !== null && { version }), ...(draft && { draft }) };
    const rollback = body.bool('rollback', true);
    // What stays has to come from a version that the history can show.
    if (!rollback && draft) throw new BadInput('Save the automation first. Without rollback only a saved version can run.');
    const record = body.has('record') ? body.within('record') : null;
    // Only a rehearsal can save a new record first and take it away again.
    if (!rollback && record && !record.has('id')) throw new BadInput('Turn on rollback mode to run the automation as if a record is created.');
    const asked = { about: 'builder', confirmed: confirmedIn(body) };
    // An automation with screens goes on through /flows/runs/..., like any other.
    const stopped = async (error: unknown): Promise<never> => { throw await whyItStopped(ctx, flowName(body), flow, error); };
    if (flow.body.screens?.length) return { screens: await automation.screens.start(ctx, flowName(body), { recordId: body.idOrNull('recordId'), inputs, ...asked, debug: { rollback, ...request } }).catch(stopped) };
    const values: RecordValues | null = record?.has('values') ? record.values('values') : null;
    const result = await automation.debug(ctx, {
      name: flowName(body), rollback, inputs, ...request, ...asked, skipEntryConditions: body.bool('skipEntryConditions', false), ...(body.has('path') && { path: body.text('path') }),
      ...(record && { record: { ...(record.has('id') && { id: record.id('id') }), ...(values && { values }) } }),
    }).catch(stopped);
    return result.question ? { question: result.question } : { result };
  }

  return [
    {
      method: 'POST', path: '/builder/objects',
      run: async ({ ctx, body }) => {
        const nameField = body.within('nameField');
        const label = nameField.text('label', { max: 80 });
        return schema.createObject(ctx, {
          name: body.name('name'), label: body.text('label', { max: 40 }), pluralLabel: body.text('pluralLabel', { max: 40 }), description: body.text('description', { max: 1000, fallback: '' }),
          ...(body.has('icon') && { icon: body.text('icon', { max: 80 }) }),
          nameField: nameField.oneOf('type', ['Text', 'AutoNumber'] as const) === 'Text' ? { label, type: 'Text' } : { label, type: 'AutoNumber', displayFormat: nameField.text('displayFormat', { max: 30 }), startingNumber: nameField.int('startingNumber', { fallback: 1 }) },
          allowActivities: body.bool('allowActivities', false), trackHistory: body.bool('trackHistory', false), searchable: body.bool('searchable', true),
        });
      },
    },
    {
      method: 'POST', path: '/builder/objects/:object/delete-check',
      run: async ({ ctx, params }): Promise<ObjectDeleteCheck> => {
        const name = params.name('object');
        const check = await schema.previewDeleteObject(ctx, name);
        return { ...check, uses: await forPeople(deps, ctx, { kind: 'object', name }, check.uses), refused: deps.mustStay({ kind: 'object', name }) ?? check.refused };
      },
    },
    {
      method: 'POST', path: '/builder/fields/:object',
      run: async ({ ctx, params, body }) => schema.createField(ctx, { object: params.name('object'), name: body.name('name'), label: body.text('label', { max: 40 }), body: body.object('body'), addToLayouts: body.texts('addToLayouts', { fallback: [] }), addRelatedListTo: body.texts('addRelatedListTo', { fallback: [] }) }),
    },
    {
      method: 'POST', path: '/builder/fields/:object/:name/preview-change',
      run: async ({ ctx, params, body }) => schema.previewFieldChange(ctx, { object: params.name('object'), name: params.name('name'), body: body.object('body') }),
    },
    {
      method: 'POST', path: '/builder/fields/:object/:name/replace-value',
      run: async ({ ctx, params, body }) => {
        // Left out by mistake, it must not empty the field on every record.
        if (!body.has('to')) throw new BadInput('"to" is missing.');
        return records.replaceValue(ctx, { object: params.name('object'), field: params.name('name'), from: body.text('from'), to: body.textOrNull('to') });
      },
    },
    { method: 'POST', path: '/builder/fields/:object/:name/delete-check', run: deleteCheck },
    { method: 'POST', path: '/builder/formula/check', run: check },
    { method: 'GET', path: '/builder/formula/functions', run: async () => FUNCTION_CATALOG },
    { method: 'POST', path: '/builder/pages/analyze', run: analyze },
    {
      method: 'POST', path: '/builder/flows/validate',
      run: async ({ ctx, body }) => {
        const draft = draftOf(body);
        if (!draft) throw new BadInput('"body" is missing.');
        const shape = shapeProblems(draft.body);
        return shape.length > 0 ? shape : automation.validate(ctx, draft);
      },
    },
    { method: 'POST', path: '/builder/flows/debug', run: debug },
    { method: 'GET', path: '/builder/flows/actions', run: async () => automation.actions.map(({ run: _run, ...about }) => about) },
    {
      method: 'GET', path: '/builder/flows/runs',
      run: async ({ ctx, query }) => {
        const runs = await automation.failures(ctx, { ...(query.has('flow') && { flow: query.designName('flow') }), limit: query.int('limit', { min: 1, max: 500, fallback: 100 }) });
        const names = await deps.names(ctx, runs.map((r) => r.userId));
        return runs.map((r) => ({ ...r, by: names.get(r.userId) ?? 'Automatic' }));
      },
    },
    { method: 'GET', path: '/builder/health', run: async ({ ctx }) => deps.health(ctx) },
  ];
}
