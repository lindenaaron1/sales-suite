/** What keeps a large file, or one that somebody made on purpose, from holding up the server. */

/** Nobody chooses a field for more columns, and every row is read as wide as the file is. */
export const MAX_COLUMNS = 1_000;

/** How long other people's requests wait at most for one piece of the work. */
const AT_MOST_MS = 25;

/**
 * The server does one thing at a time, and a file that is in memory already is read without a pause. Long work asks this at every step:
 * once in a while the answer is something to wait for, and then everybody else has a turn.
 */
export function rests(): () => Promise<void> | null {
  let since = performance.now();
  return () => {
    if (performance.now() - since < AT_MOST_MS) return null;
    return new Promise((go) => {
      setImmediate(() => {
        since = performance.now();
        go();
      });
    });
  };
}
