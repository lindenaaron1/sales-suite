// Moving through a list with the keyboard, the usual way for menus and lists.

/** The next index for an arrow, Home or End key; null when the key does not move. Skips disabled rows, goes round. */
export function moveIndex(key: string, current: number, count: number, disabled: (i: number) => boolean = () => false): number | null {
  if (count === 0) return null;
  let from: number;
  let step: 1 | -1;
  if (key === 'ArrowDown' || key === 'Down') { from = current + 1; step = 1; }
  else if (key === 'ArrowUp') { from = current < 0 ? count - 1 : current - 1; step = -1; }
  else if (key === 'Home') { from = 0; step = 1; }
  else if (key === 'End') { from = count - 1; step = -1; }
  else return null;
  for (let n = 0; n < count; n += 1) {
    const i = (((from + n * step) % count) + count) % count;
    if (!disabled(i)) return i;
  }
  return null;
}

/** The same for a row of things (tabs, stages): left and right. */
export function moveAcross(key: string, current: number, count: number, disabled?: (i: number) => boolean): number | null {
  const map: Record<string, string> = { ArrowRight: 'ArrowDown', ArrowLeft: 'ArrowUp', Home: 'Home', End: 'End' };
  const mapped = map[key];
  return mapped ? moveIndex(mapped, current, count, disabled) : null;
}

/** Typing a letter goes to the next row starting with it; typing quickly spells a word. */
export function typeAhead(labels: readonly string[], typed: string, current: number): number | null {
  const wanted = typed.toLowerCase();
  if (wanted === '') return null;
  const start = wanted.length === 1 ? current + 1 : Math.max(current, 0);
  for (let n = 0; n < labels.length; n += 1) {
    const i = (start + n) % labels.length;
    if ((labels[i] ?? '').toLowerCase().startsWith(wanted)) return i;
  }
  return null;
}

export class TypedWord {
  private word = '';
  private at = 0;
  /** Adds a key; a pause of more than half a second starts a new word. */
  add(key: string, now: number = Date.now()): string {
    this.word = now - this.at > 500 ? key : this.word + key;
    this.at = now;
    return this.word;
  }
  /** While a word is being typed a space belongs to it; otherwise the space bar presses. */
  typing(now: number = Date.now()): boolean {
    return this.word !== '' && now - this.at <= 500;
  }
}

export const isLetterKey = (e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean =>
  e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey;
