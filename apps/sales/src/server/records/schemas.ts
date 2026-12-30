import type { FieldDef, ObjectDef, ObjectDescribe, Platform, RunContext } from '@sales-suite/platform';
import { fieldForPerson, relationshipOf, UnknownNameError } from '@sales-suite/platform/records';

const byName = new WeakMap<readonly FieldDef[], Map<string, FieldDef>>();

function fieldsByName({ fields }: ObjectDescribe): Map<string, FieldDef> {
  let map = byName.get(fields);
  if (!map) {
    map = new Map(fields.map((f) => [f.name.toLowerCase(), f]));
    byName.set(fields, map);
  }
  return map;
}

/** Objects and fields as one person sees them, for one request. */
export class Schemas {
  readonly #known = new Map<string, Promise<ObjectDescribe>>();
  #objects: Promise<readonly ObjectDef[]> | null = null;

  /** `closed`: says of an object whether the person may see records of it at all; null when nothing is closed to them. */
  constructor(private readonly platform: Platform, private readonly ctx: RunContext, private readonly closed: () => Promise<((object: string) => boolean) | null> = async () => null) {}

  /** An object that is closed to the person is answered like one that is not there. */
  describe(object: string): Promise<ObjectDescribe> {
    let found = this.#known.get(object);
    if (!found) {
      found = this.closed().then((isClosed) => {
        if (isClosed?.(object)) throw new UnknownNameError('INVALID_TYPE', `There is no object named "${object}".`);
        return this.platform.records.describe(object);
      });
      this.#known.set(object, found);
    }
    return found;
  }

  objects(): Promise<readonly ObjectDef[]> {
    return (this.#objects ??= Promise.all([this.platform.records.objects(), this.closed()]).then(([all, isClosed]) => (isClosed ? all.filter((o) => !isClosed(o.name)) : all)));
  }

  async has(object: string): Promise<boolean> {
    return (await this.objects()).some((o) => o.name === object);
  }

  /** With hidden fields taken out and read-only ones marked. */
  async forPerson(object: string): Promise<ObjectDescribe> {
    const whole = await this.describe(object);
    return { ...whole, fields: whole.fields.flatMap((f) => fieldForPerson(this.ctx, f) ?? []) };
  }

  /** The field a path ends at, or null when there is none or the person may not see it. */
  async field(object: string, path: string): Promise<FieldDef | null> {
    const [step, ...rest] = path.split('.') as [string, ...string[]];
    const describe = await this.describe(object);
    if (rest.length === 0) {
      const field = fieldsByName(describe).get(step.toLowerCase());
      return field ? fieldForPerson(this.ctx, field) : null;
    }
    const lookup = describe.fields.find((f) => relationshipOf(f)?.toLowerCase() === step.toLowerCase());
    // A lookup the person may not see leads nowhere for them.
    if (lookup && !fieldForPerson(this.ctx, lookup)) return null;
    for (const target of lookup?.referenceTo ?? []) {
      if (!(await this.has(target))) continue;
      const found = await this.field(target, rest.join('.'));
      if (found) return found;
    }
    return null;
  }

  async mustField(object: string, path: string): Promise<FieldDef> {
    const field = await this.field(object, path);
    if (!field) throw new UnknownNameError('INVALID_FIELD', `There is no field "${path}" on ${object}.`);
    return field;
  }
}
