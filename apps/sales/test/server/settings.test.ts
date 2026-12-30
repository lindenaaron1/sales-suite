import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { settingsFrom } from '../../src/server/settings.js';

const ENV = { DATABASE_URL: 'postgres://user:password@127.0.0.1:5432/test' };
const DIST = join(dirname(fileURLToPath(import.meta.url)), 'dist');
const HERE = pathToFileURL(join(DIST, 'server', 'server.mjs')).href;
const command = (files: readonly string[], env = {}) => settingsFrom({ ...ENV, ...env }, HERE, (path) => files.includes(path)).aiCommand;

describe('how an AI program starts the connection', () => {
  const script = join(DIST, 'mcp.mjs');
  it('is this Node and the built connection, when the program was started without a container', () => {
    expect(command([script])).toEqual({ node: process.execPath, script });
  });
  it('is not known in a container, or before the connection was built', () => {
    expect([command([script, '/.dockerenv']), command([])]).toEqual([null, null]);
  });
  it('is what the program around the server says, when there is one', () => {
    expect(command([script], { MCP_NODE: 'a', MCP_SCRIPT: 'b' })).toEqual({ node: 'a', script: 'b' });
  });
});
