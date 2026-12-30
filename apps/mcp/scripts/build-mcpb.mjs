// Packs dist/mcp.mjs into dist/sales-suite.mcpb, the file that Claude Desktop installs from its settings. Claude Desktop brings its own Node.
import { packExtension, validateManifest } from '@anthropic-ai/mcpb';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const server = join(root, 'dist', 'mcp.mjs');
const file = join(root, 'dist', 'sales-suite.mcpb');
const home = 'https://github.com/lindenaaron1/sales-suite';

// The server itself says which tools it has, so the list in the file is never another one.
const client = new Client({ name: 'build', version: '1.0.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [server] }));
const { version } = client.getServerVersion();
const { tools } = await client.listTools();
const { prompts } = await client.listPrompts();
const texts = await Promise.all(prompts.map(async ({ name, description }) => ({ name, description, text: (await client.getPrompt({ name })).messages[0].content.text })));
await client.close();

const manifest = {
  manifest_version: '0.3', name: 'sales-suite', display_name: 'Sales Suite', version,
  description: 'Build your own CRM in Sales Suite by talking it through.',
  long_description: 'Connects Claude to Sales Suite on this computer. Claude asks you a few questions about your business in everyday words, and then builds your app: what you keep track of, your pages, lists, reminders and reports. Sales Suite has to be open. Through this connection Claude gets none of your records until you allow it in Sales Suite under Settings, AI connection. A program that can run commands on your computer can reach everything on it, Sales Suite included.',
  author: { name: 'lindenaaron1', url: 'https://github.com/lindenaaron1' }, repository: { type: 'git', url: `${home}.git` }, homepage: home, documentation: `${home}/blob/main/AI-GUIDE.md`, support: `${home}/issues`,
  server: { type: 'node', entry_point: 'server/mcp.mjs', mcp_config: { command: 'node', args: ['${__dirname}/server/mcp.mjs'], env: { SALES_SUITE_KEY: '${user_config.SALES_SUITE_KEY}', SALES_SUITE_URL: '${user_config.SALES_SUITE_URL}' } } },
  // Only somebody in a team fills these in, with what the page Settings, AI connection shows under the same two names. The key is kept as a secret.
  user_config: {
    SALES_SUITE_KEY: { type: 'string', title: 'SALES_SUITE_KEY', description: 'Only if you work in a team: your own key, from Sales Suite under Settings, AI connection. Leave it empty if you use Sales Suite alone.', sensitive: true, required: false, default: '' },
    SALES_SUITE_URL: { type: 'string', title: 'SALES_SUITE_URL', description: 'Only if your team opens Sales Suite in a browser: the address of its server, which starts with https://. Leave it empty if Sales Suite runs on this computer.', required: false, default: '' },
  },
  tools: tools.map(({ name, description }) => ({ name, description: `${description.split(/(?<=\.) /)[0]}` })), prompts: texts,
  keywords: ['crm', 'app builder'], license: 'MIT', compatibility: { platforms: ['darwin', 'win32', 'linux'], runtimes: { node: '>=22.0.0' } },
};

const folder = mkdtempSync(join(tmpdir(), 'sales-suite-mcpb-'));
try {
  mkdirSync(join(folder, 'server'));
  copyFileSync(server, join(folder, 'server', 'mcp.mjs'));
  copyFileSync(join(root, 'LICENSE'), join(folder, 'LICENSE'));
  writeFileSync(join(folder, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  rmSync(file, { force: true });
  if (!validateManifest(join(folder, 'manifest.json')) || !(await packExtension({ extensionPath: folder, outputPath: file, silent: true }))) throw new Error('The file for Claude Desktop could not be made.');
} finally {
  rmSync(folder, { recursive: true, force: true });
}
console.log(`dist/sales-suite.mcpb: ${Math.round(statSync(file).size / 1024)} kB, version ${version}, ${tools.length} tools`);
