import { LimitError } from '../records/save/limit.js';

/** An element that serves many records at once counts once, the records count one by one. */
const LIMITS = { searches: 100, saves: 150, actions: 100, 'records found': 50_000, 'records saved': 10_000 } as const;
/** The program's own work holds up everybody else on the server, so it gets half of what one run may do otherwise. */
const WORK_MS = 5_000;
const MAX_RETRIES = 2_000;

const HINT = 'Look for elements that lead back to each other, for automations that set each other off, and for elements inside a loop that get, create, update or delete records.';

type Used = { readonly [K in keyof typeof LIMITS]: number };

/** What an automation, together with every automation that its saves set off, may still use. */
export class Budget {
  private used: Used = { searches: 0, saves: 0, actions: 0, 'records found': 0, 'records saved': 0 };
  private retries = 0;
  private steps = 0;
  private worked = 0;
  private since: number | null = null;

  spend(what: keyof Used, amount = 1): void {
    this.used = { ...this.used, [what]: this.used[what] + amount };
    if (this.used[what] > LIMITS[what]) throw new LimitError(`Too many ${what} at once: automations can have ${LIMITS[what].toLocaleString('en-US')} at most. ${HINT}`);
  }

  /** What was used so far. */
  mark(): Used {
    return this.used;
  }

  /** A batch was refused and one of its records is tried by itself: what the batch used no longer counts. */
  retry(from: Used): void {
    this.used = from;
    this.retries += 1;
    if (this.retries > MAX_RETRIES) throw new LimitError(`Too many records were refused and tried again. ${HINT}`);
  }

  /** Runs elements that don't wait for the database; each of them counts itself with `step`. */
  working<T>(work: () => T): T {
    this.since = performance.now();
    try {
      return work();
    } finally {
      this.worked += performance.now() - this.since;
      this.since = null;
    }
  }

  step(): void {
    this.steps += 1;
    if (this.steps % 100 !== 0) return;
    const worked = this.worked + (this.since === null ? 0 : performance.now() - this.since);
    if (worked > WORK_MS) throw new LimitError(`The automation takes too long. ${HINT}`);
  }
}
