/** Work that goes on after its request was answered. One of each name at a time; a stopping server waits for it. */
export class Background {
  readonly #running = new Map<string, Promise<void>>();

  constructor(private readonly failed: (name: string, error: unknown) => void) {}

  /** False when the same work is still going on. */
  start(name: string, work: () => Promise<void>): boolean {
    if (this.#running.has(name)) return false;
    const run = work().catch((error: unknown) => this.failed(name.split(' ')[0]!, error)).finally(() => this.#running.delete(name));
    this.#running.set(name, run);
    return true;
  }

  /** For what a person was told in other words, so that the cause is in the log too. */
  report(name: string, error: unknown): void {
    this.failed(name, error);
  }

  isRunning(name: string): boolean {
    return this.#running.has(name);
  }

  async idle(): Promise<void> {
    while (this.#running.size > 0) await Promise.all(this.#running.values());
  }
}
