import type { FieldValue, JsonObject, RecordValues, SaveHook } from '../../src/contracts.js';
import { migrate } from '../../src/db/index.js';
import { automationMigrations, createAutomationEngine, type AutomationEngine, type AutomationOptions, type FlowBody, type FlowSource } from '../../src/automation/index.js';
import { testPlatform, type TestPlatform } from '../support/platform.js';

export interface TestAutomation extends TestPlatform {
  readonly engine: AutomationEngine;
  /** Saves an automation as a design and activates it. */
  use(...flows: readonly FlowSource[]): Promise<void>;
  off(...names: readonly string[]): Promise<void>;
  rows(object: string, fields: readonly string[], where?: RecordValues): Promise<RecordValues[]>;
}

export async function automation(options: Partial<AutomationOptions> = {}, hooks: readonly SaveHook[] = []): Promise<TestAutomation> {
  let db: TestPlatform['db'] | undefined;
  const logDb = { query: (sql: string, params?: readonly unknown[]) => db!.query(sql, params) } as AutomationOptions['logDb'];
  const engine = createAutomationEngine({ logDb, orgTimeZone: () => 'America/Chicago', ...options });
  let ready = false;
  // The platform saves its first users before the engine can be connected to it.
  const hook: SaveHook = {
    ...engine.hook,
    beforeSaveMany: async (ctx, changes) => (ready ? engine.hook.beforeSaveMany!(ctx, changes) : undefined),
    afterSaveMany: async (ctx, changes) => (ready ? engine.hook.afterSaveMany!(ctx, changes) : undefined),
  };
  const platform = await testPlatform(undefined, { hooks: [hook, ...hooks] });
  engine.connect(platform);
  ready = true;
  db = platform.db;
  await migrate(db, await automationMigrations());
  return {
    ...platform, engine,
    async use(...flows) {
      await platform.designs.seed(platform.ctx('migration'), flows.map((f) => ({ kind: 'flow' as const, name: f.name, label: f.label, body: f.body as unknown as JsonObject, active: true })), { existing: 'replace' });
    },
    async off(...names) {
      for (const name of names) await platform.designs.deactivate(platform.ctx('builder'), { kind: 'flow', name });
    },
    async rows(object, fields, where = {}) {
      const { records } = await platform.records.query(platform.ctx(), {
        object, fields, sort: [{ field: fields[0]!, direction: 'asc' }], filters: Object.entries(where).map(([field, value]) => ({ field, operator: 'equals' as const, value, literal: true })),
      });
      return records.map((r) => r.values);
    },
  };
}

export const flow = (name: string, body: Partial<FlowBody>): FlowSource => ({ name, label: name.replaceAll('_', ' '), version: 1, body: { processType: 'AutoLaunchedFlow', ...body } });
export const to = (targetReference: string) => ({ targetReference });
export const ref = (elementReference: string) => ({ elementReference });
export const lit = (value: FieldValue) => (typeof value === 'number' ? { numberValue: value } : typeof value === 'boolean' ? { booleanValue: value } : { stringValue: value });
export const when = (leftValueReference: string, operator: 'EqualTo' | 'IsNull' | 'NotEqualTo' | 'GreaterThan' | 'IsChanged' | 'WasSelected' | 'LessThan', value: FieldValue | { elementReference: string }) => ({
  leftValueReference, operator, rightValue: typeof value === 'object' && value !== null ? value : lit(value),
});
export const set = (assignToReference: string, value: FieldValue | { elementReference: string }, operator: 'Assign' | 'Add' | 'Subtract' | 'AssignCount' = 'Assign') => ({
  assignToReference, operator, value: typeof value === 'object' && value !== null ? value : lit(value),
});
