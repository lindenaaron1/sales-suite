import { DesignError, type Design, type DesignKind, type JsonObject, type RunContext } from '@sales-suite/platform';
import { BadInput } from '@sales-suite/app-builder';
import type { Core } from '../core/core.js';

export interface NewDesign {
  readonly kind: DesignKind;
  /** What stands in front of the name, such as `Lead.` for a list view. */
  readonly prefix?: string;
  readonly label: string;
  /** The API name the person typed; without one it is made from the label. */
  readonly name?: string | null;
  /** The name when the label has no letter or digit in it, and what goes in front of one that starts with a digit. */
  readonly fallback: string;
  readonly body: JsonObject;
  readonly ownerId: string | null;
  readonly summary: string;
}

/** Saves a design under the name the person chose, or else under a free one made from its label. */
export async function saveNew({ platform }: Pick<Core, 'platform'>, ctx: RunContext, { kind, prefix = '', label, name, fallback, body, ownerId, summary }: NewDesign): Promise<Design> {
  if (name) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name) || /__|_$/.test(name)) throw new BadInput('An API name starts with a letter and has only letters, digits and single underscores, not at the end. It has at most 40 characters.');
    try {
      return await platform.designs.save(ctx, { kind, name: `${prefix}${name}`, label, body, baseVersion: null, ownerId, summary });
    } catch (error) {
      if (error instanceof DesignError && error.code === 'DUPLICATE') throw new BadInput(`The API name "${name}" is taken. Choose another one.`);
      throw error;
    }
  }
  const words = label.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const start = (!words ? fallback : /^[A-Za-z]/.test(words) ? words : `${fallback}_${words}`).slice(0, 36).replace(/_+$/, '');
  for (let n = 0; ; n++) {
    try {
      return await platform.designs.save(ctx, { kind, name: `${prefix}${start}${n === 0 ? '' : `_${n}`}`, label, body, baseVersion: null, ownerId, summary });
    } catch (error) {
      // Another person may have a private one of the same name, which this one can't see.
      if (!(error instanceof DesignError) || error.code !== 'DUPLICATE' || n >= 50) throw error;
    }
  }
}
