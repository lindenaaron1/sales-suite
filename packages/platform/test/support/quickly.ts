import { expect } from 'vitest';

/**
 * Work on a text of 200,000 characters that takes no longer than a moment. The length doubles from a short one on: a pattern
 * whose time grows with a power of the length then fails after seconds, and doesn't hold the tests up for hours.
 */
export function quickly(work: (length: number) => void): void {
  for (let length = 50; length < 400_000; length *= 2) {
    const size = Math.min(length, 200_000);
    const began = performance.now();
    work(size);
    expect(performance.now() - began, `milliseconds for ${size} characters`).toBeLessThan(500);
  }
}
