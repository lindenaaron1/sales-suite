// The licence texts that go with the program.
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { licenceTexts, textWithoutFile } from '../../../scripts/licences.mjs';

const root = join(import.meta.dirname, '../../..');
const of = (name: string) => licenceTexts(root, [`node_modules/${name}/package.json`]);

test('a package without a licence file gives the text in its README, with its own copyright line', () => {
  for (const [name, holder] of [['pg-types', '2014 Brian M. Carlson'], ['pgpass', '2013-2016 Hannes Hörl']] as const) {
    expect(of(name)).toContain(`Copyright (c) ${holder}\n\nPermission is hereby granted`);
    expect(of(name)).toContain('THE SOFTWARE IS PROVIDED "AS IS"');
  }
});

test('without a text in the README it gives the standard text with the author as the holder', () => {
  expect(of('abstract-logging')).toContain('MIT License\n\nCopyright (c) James Sumners\n\nPermission is hereby granted');
  expect(textWithoutFile('no-such-folder', { name: 'made-up', version: '1.0.0', license: 'MIT' })).toContain('Copyright (c) the authors of made-up');
});

test('a licence without a text stops the build', () => {
  expect(() => textWithoutFile('no-such-folder', { name: 'made-up', version: '1.0.0', license: 'Some-Other-1.0' })).toThrow(/made-up 1\.0\.0 ships no licence text/);
});

test('a notice that stands only in the code of a package is there too', () => {
  expect(of('@fastify/deepmerge')).toContain('James Halliday, Josh Duff, and other contributors of deepmerge');
});
