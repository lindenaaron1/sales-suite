import { htmlUse } from '../formula/index.js';
import { fieldAt } from './formula.js';
import type { FieldModel, Model } from './model.js';

interface Undecided {
  readonly field: FieldModel;
  /** The formula fields it names, also through lookups. */
  readonly names: readonly FieldModel[];
}

/** Marks the text formulas that are HTML only because they name another HTML formula. */
export function markHtmlFormulas(model: Model): void {
  const html = new Set<FieldModel>();
  let undecided: Undecided[] = [];
  for (const object of model.objects.values()) {
    for (const field of object.fields) {
      // A locked function gives plain text in place of the formula.
      if (field.type !== 'formula' || field.formula === undefined || field.computedBy) continue;
      const { calls, paths } = htmlUse(field.formula);
      if (calls) html.add(field);
      else undecided.push({ field, names: paths.flatMap((path) => fieldAt(model, object, path) ?? []).filter((f) => f.type === 'formula') });
    }
  }
  // Each round adds at least one field, so formulas that name each other end it as well.
  for (;;) {
    const found = undecided.filter(({ names }) => names.some((f) => html.has(f)));
    if (found.length === 0) break;
    for (const { field } of found) html.add(field);
    undecided = undecided.filter(({ field }) => !html.has(field));
  }
  for (const field of html) if (field.resultType === 'string') Object.assign(field, { htmlFormatted: true });
}
