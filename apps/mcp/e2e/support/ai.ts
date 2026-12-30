// An AI program for the tests: the client of the official package, on the real command.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { programUrl } from '../../../../desktop/test/plain.ts';
import { ownCommand, ROOT } from './program.ts';

export interface Said {
  readonly error: boolean;
  /** The sentences, without the details. */
  readonly text: string;
  /** The details, when there are any. */
  readonly data: any;
}
export interface Ai {
  readonly client: Client;
  readonly call: (tool: string, input?: Record<string, unknown>) => Promise<Said>;
  /** The same, and it has to go well. */
  readonly ok: (tool: string, input?: Record<string, unknown>) => Promise<Said>;
  /** What the server wrote beside the protocol. */
  readonly beside: () => string;
  readonly close: () => Promise<void>;
}

/** The command of the installed program or of the container (TEST_PROGRAM), otherwise the built file. MCP_COMMAND: another command as a JSON list, such as ["docker","exec","-i","sales-suite","node","/app/mcp.mjs"]. */
export function command(): readonly string[] {
  const given = process.env['MCP_COMMAND'];
  if (given) return JSON.parse(given) as string[];
  if (ownCommand) return ownCommand;
  const file = join(ROOT, 'dist', 'mcp.mjs');
  if (!existsSync(file)) throw new Error('Run "npm run build:mcp" first: dist/mcp.mjs is missing.');
  return [process.execPath, file];
}

export async function connectAi(url: string, name = 'test-ai', parts = command()): Promise<Ai> {
  const [program = '', ...args] = parts;
  const { PATH, SystemRoot } = process.env;
  const transport = new StdioClientTransport({ command: program, args, stderr: 'pipe', env: { ...(PATH && { PATH }), ...(SystemRoot && { SystemRoot }), ...(url !== programUrl && { SALES_SUITE_URL: url }) } });
  let beside = '';
  transport.stderr?.on('data', (d) => { beside += d; });
  const client = new Client({ name, version: '1.0.0' });
  await client.connect(transport);
  const call = async (tool: string, input: Record<string, unknown> = {}): Promise<Said> => {
    const answer = await client.callTool({ name: tool, arguments: input }, undefined, { timeout: 120_000 });
    const [first] = answer.content as readonly { readonly type: string; readonly text: string }[];
    const whole = first?.text ?? '';
    const at = whole.startsWith('{') ? 0 : whole.indexOf('\n\n{');
    return { error: answer.isError === true, text: at === 0 ? '' : at > 0 ? whole.slice(0, at) : whole, data: at < 0 || answer.isError ? undefined : JSON.parse(whole.slice(at)) };
  };
  const ok = async (tool: string, input?: Record<string, unknown>): Promise<Said> => {
    const said = await call(tool, input);
    if (said.error) throw new Error(`${tool} was refused: ${said.text}\n${JSON.stringify(input).slice(0, 1500)}`);
    return said;
  };
  return { client, call, ok, beside: () => beside, close: () => client.close() };
}
