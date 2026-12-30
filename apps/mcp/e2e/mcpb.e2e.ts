// The file for Claude Desktop: valid, and its server gives the same tools and talks to the program.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { connectAi } from './support/ai.ts';
import { ROOT, startProgram, type Program } from './support/program.ts';

/** MCPB_FILE: another file, such as the one of a release. */
const FILE = process.env['MCPB_FILE'] ?? join(ROOT, 'dist', 'sales-suite.mcpb');
const mcpb = (...args: readonly string[]): string => execFileSync(process.execPath, [join(ROOT, 'node_modules', '@anthropic-ai', 'mcpb', 'dist', 'cli', 'cli.js'), ...args], { encoding: 'utf8', stdio: 'pipe' });
const folder = mkdtempSync(join(tmpdir(), 'mcpb-'));
let program: Program;
beforeAll(async () => {
  if (!existsSync(FILE)) throw new Error('Run "npm run build:mcpb" first: dist/sales-suite.mcpb is missing.');
  mcpb('unpack', FILE, folder);
  program = await startProgram();
});
afterAll(async () => { await program?.stop(); rmSync(folder, { recursive: true, force: true }); });

test('the manifest is right', () => {
  expect(mcpb('validate', join(folder, 'manifest.json'))).toContain('passes');
});

test('the server in the file gives the same tools, started the way the manifest says', async () => {
  const { server, tools } = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
  expect(server.mcp_config.command).toBe('node');
  const inside = await connectAi(program.url, 'claude-ai', [process.execPath, ...server.mcp_config.args.map((a: string) => a.replace('${__dirname}', folder))]);
  const beside = await connectAi(program.url, 'claude-ai');
  const listed = (await inside.client.listTools()).tools;
  expect(listed).toEqual((await beside.client.listTools()).tools);
  expect(tools.map((t: { name: string }) => t.name)).toEqual(listed.map((t) => t.name));
  expect((await inside.ok('list_apps')).data.apps[0].label).toBe('Sales');
  expect((await program.call('GET', '/ai')).body.lastUsed.client).toBe('Claude Desktop');
  await inside.close();
  await beside.close();
});
