import { createHash, randomInt } from 'node:crypto';
import type { Json } from '@sales-suite/platform';
import type { AiAsk } from '@sales-suite/platform/api';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Each person's own. The oldest makes room, whatever an AI program goes on asking. */
const MOST = 20;

interface Kept { readonly id: number; readonly user: string; readonly what: string; readonly text: string; readonly at: number; readonly said: { readonly yes: boolean; readonly at: number } | null }
export interface Ask {
  /** Tells this change from every other one. */
  readonly what: Json;
  /** Several lines. Names in it can come from an AI program. */
  readonly text: string;
  /** The yes counts for everything of this kind for an hour, not for one change. */
  readonly forAnHour?: boolean;
}

/**
 * What the AI program of a person wants to do and does only after this person's yes. Only a page of the program can answer, never the
 * AI program itself. A yes is for exactly one change and is good for an hour, and so is a no. After a restart everything is asked again.
 */
export class AiAsks {
  readonly #kept = new Map<number, Kept>();

  /** Whether the person said yes. When they haven't been asked yet, they are from now on. A yes for one change is used up by this. */
  answerTo(user: string, { what, text, forAnHour = false }: Ask, now: Date): 'yes' | 'no' | 'waits' {
    const at = now.getTime();
    this.#forget(at);
    const key = createHash('sha256').update(JSON.stringify(what)).digest('base64url');
    const same = this.#of(user).find((k) => k.what === key && k.text === text);
    if (same?.said) {
      if (same.said.yes && !forAnHour) this.#kept.delete(same.id);
      return same.said.yes ? 'yes' : 'no';
    }
    if (!same) {
      const id = randomInt(1, 2 ** 47);
      this.#kept.set(id, { id, user, what: key, text, at, said: null });
      const own = this.#of(user);
      if (own.length > MOST) this.#kept.delete(own[0]!.id);
    }
    return 'waits';
  }

  /** The questions that wait for this person, the oldest first. */
  waiting(user: string, now: Date): readonly AiAsk[] {
    this.#forget(now.getTime());
    return this.#of(user).filter((k) => k.said === null).map(({ id, text }) => ({ id, text }));
  }

  /** The person's answer. Of a question that isn't theirs or is answered already, nothing is kept. */
  answer(user: string, id: number, yes: boolean, now: Date): void {
    const kept = this.#kept.get(id);
    if (kept?.user === user && kept.said === null) this.#kept.set(id, { ...kept, said: { yes, at: now.getTime() } });
  }

  readonly #of = (user: string): readonly Kept[] => [...this.#kept.values()].filter((k) => k.user === user);

  #forget(now: number): void {
    for (const { id, at, said } of this.#kept.values()) if (said ? now - said.at >= HOUR_MS : now - at >= DAY_MS) this.#kept.delete(id);
  }
}
