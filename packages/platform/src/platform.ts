import type { DesignStore, FieldResolver, ObjectHook } from './design-store/types.js';
import { DesignSnapshots } from './design-store/snapshots.js';
import { createDesignStore, DESIGN_CHECK_MS } from './design-store/store.js';
import type { Db, DesignRef, RunContext, SaveHook, UserContext } from './contracts.js';
import type { Database } from './db/database.js';
import { FieldCipher, masked } from './records/crypto.js';
import type { FormulaOptions } from './records/formula.js';
import { Models } from './records/models.js';
import { createApplier } from './records/schema/applier.js';
import { createSchemaService, type SchemaService } from './records/schema/service.js';
import { createRecords, type Records } from './records/service.js';

export interface PlatformOptions extends FormulaOptions {
  readonly db: Database;
  /** Run around every save, in this order: automations first, then the locked rules. */
  readonly hooks?: readonly SaveHook[];
  /** Asked before an object is deleted, and told when it is erased. */
  readonly objectHook?: ObjectHook;
  /** 32 bytes, for Text (Encrypted) fields. */
  readonly encryptionKey?: Buffer;
  /** Who sees encrypted text in full. Nobody when absent. */
  readonly maySeeEncrypted?: (user: UserContext) => boolean;
  /** Who manages every folder of reports and dashboards, and may have a dashboard run as somebody else. Everybody when absent. */
  readonly managesReports?: (user: UserContext) => boolean;
  /** Who may change a design that is locked for everybody else. Nobody when absent. */
  readonly opensFor?: (user: UserContext, design: DesignRef) => boolean;
  /** Why somebody may not change this design in any way; null when they may. Everybody may when absent. */
  readonly mayChange?: (user: UserContext, design: DesignRef) => string | null;
  /** Who may change which roles a field is hidden from or locked for. Everybody who may change the field when absent. */
  readonly setsAccess?: (user: UserContext) => boolean;
  /** Tests move it. */
  readonly clock?: () => Date;
  /** How long this server may use its copies of the designs before asking whether they changed. */
  readonly designCheckMs?: number;
}

export interface Platform {
  readonly designs: DesignStore;
  readonly records: Records;
  readonly schema: SchemaService;
  /** Follows a path such as `Account.Owner.Name` from an object to its field; null when it leads nowhere. */
  readonly resolveField: FieldResolver;
  /** A context for one request or one job, with the platform's database and clock. */
  context(user: UserContext, source: RunContext['source'], db?: Db): RunContext;
}

export function createPlatform(options: PlatformOptions): Platform {
  const formulas: FormulaOptions = { computed: options.computed, labels: options.labels };
  const snapshots = new DesignSnapshots(options.designCheckMs ?? DESIGN_CHECK_MS);
  const models = new Models(snapshots);
  const cipher = new FieldCipher(options.encryptionKey ?? null);

  const designs: DesignStore = createDesignStore({
    snapshots, resolveField: models.resolve, managesReports: options.managesReports, opensFor: options.opensFor, mayChange: options.mayChange, objectHook: options.objectHook,
    applier: createApplier({
      ...formulas, hooks: options.hooks ?? [], objectHook: options.objectHook ?? null, setsAccess: options.setsAccess, model: (ctx) => models.current(ctx), field: (ctx, name, label, body) => models.field(ctx, name, label, body),
      whereUsed: (ctx, target) => designs.whereUsed(ctx as RunContext, target),
    }),
  });
  const records = createRecords({
    ...formulas, models, cipher, describeDb: options.db, hooks: options.hooks ?? [],
    reveal: (ctx, field, stored) => {
      const plain = cipher.decrypt(stored);
      return options.maySeeEncrypted?.(ctx.user) ? plain : masked(field, plain);
    },
  });
  return {
    designs, records, schema: createSchemaService(designs, models, formulas), resolveField: models.resolve,
    context: (user, source, db) => ({ db: db ?? options.db, user, source, now: (options.clock ?? (() => new Date()))() }),
  };
}
