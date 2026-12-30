/** A page asks again by itself for this long after the person did something last. */
export const LOOK_FOR_MS = 5 * 60_000;

let lastAction: number | null = null;
/** How long ago the person did something on this page. */
export function sinceAction(): number {
  if (lastAction === null) {
    lastAction = Date.now();
    const acted = (): void => { lastAction = Date.now(); };
    for (const event of ['pointermove', 'pointerdown', 'keydown', 'wheel']) window.addEventListener(event, acted, { capture: true, passive: true });
    // Without capture this is the window itself; a page that puts the cursor in a box is no action of the person.
    window.addEventListener('focus', acted);
  }
  return Date.now() - lastAction;
}

/** May a page look again by itself now? Only while it can be seen and the person did something lately. */
export const mayLookAgain = (): boolean => sinceAction() <= LOOK_FOR_MS && !document.hidden;
