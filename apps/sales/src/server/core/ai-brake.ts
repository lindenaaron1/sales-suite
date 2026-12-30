import { SAID } from '@sales-suite/platform/api';
import { Refusal } from '@sales-suite/app-builder';
import type { AiAsks } from './ai-asks.js';

const HOUR_MS = 3_600_000;
/** So many records of the person's an AI program may change within an hour before it has to ask. */
export const MOST_CHANGED = 100;

/** The records that were there before and that one person's AI program changed, and those it made itself. By id, with the moment. */
interface Done { readonly changed: Map<string, number>; readonly made: Map<string, number> }

/**
 * An AI program changes one record with each call. A thousand calls change a thousand records, so they are counted: for the person, over
 * all AI programs that work for them. After a restart the count begins again.
 */
export class AiBrake {
  readonly #done = new Map<string, Done>();

  constructor(private readonly asks: AiAsks) {}

  /** Runs one change of a record, or refuses it. A change that fails is not counted. */
  async change<T>(user: string, id: string, now: Date, run: () => Promise<T>): Promise<T> {
    const { changed, made } = this.#of(user, now);
    if (made.has(id)) return run();
    const before = changed.get(id);
    if (before === undefined && changed.size >= MOST_CHANGED) {
      const text = `Your AI has changed ${MOST_CHANGED} or more different records within an hour and wants to change more.\nThe values from before stay in the history of each record.\nA yes counts for one hour.`;
      const said = this.asks.answerTo(user, { what: ['many records'], text, forAnHour: true }, now);
      if (said !== 'yes') throw new Refusal(403, `${MOST_CHANGED} different records were changed for your person within an hour. ${said === 'no' ? SAID.aiNo : SAID.aiWaits}`);
    }
    // Counted before it is saved, so that many calls at the same moment don't slip through.
    changed.set(id, now.getTime());
    try {
      return await run();
    } catch (error) {
      if (before === undefined) changed.delete(id);
      else changed.set(id, before);
      throw error;
    }
  }

  /** What the AI program made itself it may go on working on. */
  made(user: string, id: string, now: Date): void {
    this.#of(user, now).made.set(id, now.getTime());
  }

  #of(user: string, now: Date): Done {
    const done = this.#done.get(user) ?? { changed: new Map(), made: new Map() };
    this.#done.set(user, done);
    for (const kept of [done.changed, done.made]) for (const [id, at] of kept) if (now.getTime() - at >= HOUR_MS) kept.delete(id);
    return done;
  }
}
