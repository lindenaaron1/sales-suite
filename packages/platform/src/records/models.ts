import type { DesignKind, JsonObject, RunContext } from '../contracts.js';
import type { DesignSnapshots } from '../design-store/snapshots.js';
import type { FieldResolver } from '../design-store/types.js';
import { buildModel } from './model-build.js';
import { fieldFromDesign } from './model-fields.js';
import { resolvePath, type FieldModel, type Model } from './model.js';

const KINDS: readonly DesignKind[] = ['object', 'field', 'validationRule', 'globalValueSet', 'searchLayout'];

/** Objects and fields as the engines use them, built once per state of the designs. */
export class Models {
  #built: { readonly parts: readonly object[]; readonly model: Model }[] = [];

  constructor(private readonly snapshots: DesignSnapshots) {}

  async current(ctx: Pick<RunContext, 'db'>): Promise<Model> {
    const parts: readonly object[] = await this.snapshots.kinds(ctx.db, KINDS);
    const known = this.#built.find((b) => b.parts.every((p, i) => p === parts[i]));
    if (known) return known.model;
    const [objects, fields, rules, valueSets, searchLayouts] = parts as [never, never, never, never, never];
    const model = buildModel({ objects, fields, rules, valueSets, searchLayouts });
    this.#built = [{ parts, model }, ...this.#built].slice(0, 3);
    return model;
  }

  async field(ctx: Pick<RunContext, 'db'>, name: string, label: string, body: JsonObject): Promise<FieldModel> {
    const sets = await this.snapshots.kind(ctx.db, 'globalValueSet');
    const [object, field] = name.split('.') as [string, string];
    return fieldFromDesign({ object, name: field, label, body, locked: false, designId: null }, (set) => sets.get(set.toLowerCase())?.newest.body);
  }

  readonly resolve: FieldResolver = Object.assign(
    async (ctx: Pick<RunContext, 'db'>, object: string, path: string) => follow(await this.current(ctx), object, path),
    {
      forOneQuestion: (ctx: Pick<RunContext, 'db'>): FieldResolver => {
        let model: Promise<Model> | null = null;
        return async (_, object, path) => follow(await (model ??= this.current(ctx)), object, path);
      },
    },
  );
}

function follow(model: Model, object: string, path: string): { readonly object: string; readonly field: string } | null {
  const from = model.find(object);
  const end = from && resolvePath(model, from, path);
  return end ? { object: end.object.def.name, field: end.field.name } : null;
}
