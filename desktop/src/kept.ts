// What the pages of the program left behind on this computer: cookies and storage, service workers, and the copies of pages
// and scripts that a window keeps so that they load faster. A program that joined a team shows pages of another computer at
// the very address of its own. So whatever the pages of the one left must be gone before a page of the other is shown: a
// kept page of the team would run again later, with the person's own data behind it.
import { session } from 'electron'
import { existsSync, rmSync, writeFileSync } from 'node:fs'

/** Is the mark there? Then a change was cut off, and no page may be shown before `forgetPages` has come to its end. */
export const mustForget = (mark: string): boolean => existsSync(mark)

/** Written down before a change begins, so that a start after a power cut deletes first. */
export function markToForget(mark: string): void {
  writeFileSync(mark, 'Everything the pages of this program kept is deleted before it shows a page again.\n')
}

/** Deletes all of it. The mark goes last: when anything fails it stays, and the next start deletes again. */
export async function forgetPages(mark: string): Promise<void> {
  try { markToForget(mark) } catch { /* deleting goes on without the mark */ }
  const kept = session.defaultSession
  // The copies of pages and scripts: one of them would run without the server being asked.
  await kept.clearCache()
  await kept.clearCodeCaches({})
  // Cookies, every kind of storage, and service workers, which answer in the place of the server.
  await kept.clearStorageData()
  await kept.clearAuthCache()
  rmSync(mark, { force: true })
}

export type Changed<T> = { done: true; result: T } | { done: false; why: unknown }

/**
 * The program changes whose data it shows: the person's own, or a team's on another computer. Everything is stopped, then
 * `change` writes down whose it is from now on, then all that the pages kept is deleted. The deleting is done whatever went
 * wrong before, also when the program could not be stopped. `done: false`: nothing was changed, and `why` says what failed.
 * Throws when the deleting itself failed. Then nothing may start: the mark stays, and the next start deletes first.
 */
export async function changeWhose<T>(mark: string, stop: () => Promise<void>, change: () => T | Promise<T>): Promise<Changed<T>> {
  let went: Changed<T>
  try {
    markToForget(mark)
    await stop()
    went = { done: true, result: await change() }
  } catch (why) {
    went = { done: false, why }
  }
  await forgetPages(mark)
  return went
}
