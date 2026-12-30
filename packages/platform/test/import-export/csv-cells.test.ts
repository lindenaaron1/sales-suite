import { expect, it } from 'vitest';
import { defused, undefused } from '../../src/import-export/write/csv.js';

it('no cell that a person typed is a formula in Excel, whichever way it begins, and the import takes the mark off again', () => {
  for (const text of ['=1+1', '+1+cmd', '-2+3', '@SUM(A1)', '\t=1+1', '\r=1+1']) {
    expect(defused(text), JSON.stringify(text)).toBe(`'${text}`);
    expect(undefused(defused(text)), JSON.stringify(text)).toBe(text);
  }
  for (const text of ['+15555550100', '-5.5', 'dana@example.com', "'quoted'", '']) expect(defused(text), text).toBe(text);
});
