import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { LICENCES_FILE, licencesText } from '../build/licences';

it('the file served with the program gives the credit and holds the three licences whole', () => {
  const text = licencesText();
  // The whole file, credit and names included, is the one that was compared with the originals.
  expect(createHash('sha256').update(text).digest('hex')).toBe(JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../vendor/sha256.json'), 'utf8'))['licences.txt']);
  expect(text).toContain('THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS');
  expect(text.match(/https:\/\/creativecommons\.org\/licenses\/by-nd\/4\.0\/legalcode/g)?.length).toBeGreaterThanOrEqual(2);
  expect(readFileSync(path.resolve(import.meta.dirname, '../../../index.html'), 'utf8')).toContain(`<link rel="license" href="/${LICENCES_FILE}" />`);
});

it('the notices of the program hold the texts of the design files word for word', () => {
  const read = (file: string): string => readFileSync(path.resolve(import.meta.dirname, file), 'utf8').replace(/\r\n/g, '\n');
  expect(read('../../../../THIRD_PARTY_NOTICES.md').includes(read('../vendor/licences.txt').trim()), 'Run "npm run build" and "npm run notices".').toBe(true);
});
