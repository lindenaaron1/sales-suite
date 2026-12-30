// Between the screens that notice a changed design and the list of apps in the launcher and the rail.
const listeners = new Set<() => void>();

export function onOwnApps(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** An app may have been made, changed or deleted. */
export const tellOwnApps = (): void => listeners.forEach((listener) => listener());
