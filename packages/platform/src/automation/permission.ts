import type { Json, RunContext } from '../contracts.js';
import type { FlowScreenView } from '../api.js';
import type { EngineCore } from './engine-core.js';
import type { Run } from './run.js';
import type { Interview } from './types.js';

export type Question = NonNullable<FlowScreenView['question']>;
export interface Touched { readonly object: string; readonly id: string }
export interface Written extends Touched { /** The API names of the fields that it wrote. */ readonly fields: readonly string[] }

/** What an automation did in one click or one run that a person started, before it is kept. */
export interface Click {
  /** The id of the automation that was started, and the version that ran. */
  readonly flow: string;
  readonly version: number;
  /** Every record that is deleted, also along with another one and by automations that this one set off; none that was made in this run. */
  readonly deleted: readonly Touched[];
  /** The records that this automation changed, or one that it calls. */
  readonly changed: readonly Written[];
  /** How many records of each object it made and left there, also by automations that this one set off. */
  readonly made: readonly { readonly object: string; readonly count: number }[];
  /** What the caller said about the start, as it was. */
  readonly about: Json;
}

/** Decides about what an automation deletes and changes. The automation does its work first or stops right before it: no list says what it might do. */
export interface Permission {
  /** For a run that nobody watches: whether this automation may delete now. Otherwise it stops before the deletion and waits for `release`. */
  mayDelete(ctx: RunContext, flow: string): Promise<boolean>;
  /** For a run that a person started: whether all this may stay. `confirmed` is the yes to a question. */
  mayStay(ctx: RunContext, click: Click, confirmed: number | null): Promise<boolean>;
  /** Asked once everything is undone. */
  question(ctx: RunContext, click: Click): Promise<Question>;
}

/** The click is undone, and the person is asked. */
export class MustAsk extends Error {
  constructor(readonly click: Click) {
    super('The person has to be asked first.');
    this.name = 'MustAsk';
  }
}

/** Collects what a run deletes and changes. */
export class Effects {
  private deleted = new Map<string, string>();
  private changed = new Map<string, Written>();
  /** By id, with the object; null for one that is gone again. */
  private made = new Map<string, string | null>();

  /** A record that this very run made was never there for the person. */
  delete(object: string, id: string): void {
    if (this.made.has(id)) this.made.set(id, null);
    else this.deleted.set(id, object);
  }
  change(object: string, id: string, fields: readonly string[]): void {
    if (!this.made.has(id)) this.changed.set(id, { object, id, fields: [...new Set([...this.changed.get(id)?.fields ?? [], ...fields])].sort() });
  }
  make(object: string, id: string): void { this.made.set(id, object); }

  /** Goes back to this moment when it is called: a save was undone. */
  mark(): () => void {
    const [deleted, changed, made] = [new Map(this.deleted), new Map(this.changed), new Map(this.made)];
    return () => { [this.deleted, this.changed, this.made] = [deleted, changed, made]; };
  }

  /** The run undoes everything that it did so far. */
  clear(): void { [this.deleted, this.changed, this.made] = [new Map(), new Map(), new Map()]; }

  readonly all = (): Pick<Click, 'deleted' | 'changed' | 'made'> => {
    const counts = new Map<string, number>();
    for (const object of this.made.values()) if (object !== null) counts.set(object, (counts.get(object) ?? 0) + 1);
    return {
      deleted: [...this.deleted].map(([id, object]) => ({ object, id })).sort(byId), changed: [...this.changed.values()].sort(byId),
      made: [...counts].map(([object, count]) => ({ object, count })).sort((a, b) => (a.object < b.object ? -1 : 1)),
    };
  };
}
const byId = (a: Touched, b: Touched): number => (a.id < b.id ? -1 : 1);

/** At the end of what a person started, inside its transaction. */
export async function settle(core: EngineCore, run: Run, interview: Interview, about: Json, confirmed: number | null): Promise<void> {
  const { permission } = core.options;
  const frame = interview.frames[0]!;
  if (!permission || !run.effects) return;
  const { deleted, changed, made } = run.effects.all();
  const own = interview.trigger?.change.record.id;
  const click: Click = { flow: frame.design ?? '', version: frame.version, deleted, changed: changed.filter(({ id }) => id !== own), made, about };
  if (click.deleted.length + click.changed.length > 0 && !await permission.mayStay(run.ctx, click, confirmed)) throw new MustAsk(click);
}

/** The time of a run that waits for the person's yes: it never comes by itself. */
export const NEVER = '9999-12-31T00:00:00.000Z';
