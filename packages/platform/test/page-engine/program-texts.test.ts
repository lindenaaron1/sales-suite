import { expect, it } from 'vitest';
import { fillIn, namesToFill, textProblem } from '../../src/page-engine/index.js';

it('fills in what a text names, with or without spaces', () => {
  expect(fillIn('{{name}}, {{ title }} {{else}}', { name: 'Ann', title: 'Manager' })).toBe('Ann, Manager {{else}}');
  expect(namesToFill('{{name}}, {{ title }} {{')).toEqual(['name', 'title']);
});

it('a text with a place that is never closed is read at once', () => {
  for (const length of [2_000, 50_000]) {
    const text = `{{${' '.repeat(length)}`;
    const began = performance.now();
    expect(textProblem('email_signature_text', text)).toBeNull();
    expect(fillIn(text, {})).toBe(text);
    expect(performance.now() - began).toBeLessThan(1_000);
  }
}, 60_000);
