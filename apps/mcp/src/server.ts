import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ErrorCode, GetPromptRequestSchema, ListPromptsRequestSchema, ListToolsRequestSchema, McpError, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { INSTRUCTIONS, PROMPT, REMINDER } from './guide.js';
import { connect, PlainError } from './program.js';
import type { Answer, Session } from './tool.js';
import { TOOLS } from './tools/index.js';

/** The programs whose own name for themselves says little to a person. */
const NAMES: Readonly<Record<string, string>> = { 'claude-ai': 'Claude Desktop', 'claude-code': 'Claude Code', 'codex-mcp-client': 'ChatGPT (Codex)' };
/** What the settings page calls the AI program: "Last used by Claude Desktop". */
export const clientName = (info: { readonly name: string; readonly title?: string | undefined } | undefined): string => (info ? NAMES[info.name.toLowerCase()] ?? (info.title || info.name) : 'AI program');

const text = (words: string, isError = false): CallToolResult => ({ content: [{ type: 'text', text: words }], ...(isError && { isError: true }) });

export const wordsOf = ({ say, data }: Answer): string => [say, data === undefined ? undefined : JSON.stringify(data)].filter((p) => p !== undefined).join('\n\n') || 'Done.';

/** A sentence that tells what to correct, and below it everything else that is wrong. */
export function wordsOfError(error: unknown): string {
  if (!(error instanceof PlainError)) return 'Something went wrong in the connection itself. Try again.';
  const more = error.problems.filter((p) => !error.message.includes(p));
  return more.length === 0 ? error.message : `${error.message}\n${more.map((p) => `- ${p}`).join('\n')}`;
}

export interface Options { readonly url: string; readonly version: string; /** The key of a person in a team. */ readonly key?: string | null }

export function makeServer({ url, version, key = null }: Options): Server {
  const server = new Server({ name: 'sales-suite', title: 'Sales Suite', version }, { capabilities: { tools: {}, prompts: {} }, instructions: INSTRUCTIONS });
  const session: Session = { version, program: connect(url, () => clientName(server.getClientVersion()), key), told: new Set() };
  let started = false;
  let reminded = false;

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: TOOLS.map(({ name, title, description, inputSchema, marks }) => ({ name, title, description, inputSchema: inputSchema as { type: 'object' }, annotations: { title, ...marks } })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async ({ params }): Promise<CallToolResult> => {
    const tool = TOOLS.find((t) => t.name === params.name);
    if (!tool) return text(`There is no tool "${params.name}". There are: ${TOOLS.map((t) => t.name).join(', ')}.`, true);
    try {
      const words = wordsOf(await tool.run(params.arguments, session));
      if (tool.name === 'get_started') started = true;
      if (started || reminded) return text(words);
      reminded = true;
      return { content: [{ type: 'text', text: words }, { type: 'text', text: REMINDER }] };
    } catch (error) {
      if (!(error instanceof PlainError)) console.error(`${tool.name}:`, error);
      return text(wordsOfError(error), true);
    }
  });

  const prompt = { name: 'build_my_crm', title: 'Build my own CRM', description: 'Talk it through with me, then build it part by part.' };
  server.setRequestHandler(ListPromptsRequestSchema, () => ({ prompts: [prompt] }));
  server.setRequestHandler(GetPromptRequestSchema, ({ params }) => {
    if (params.name !== prompt.name) throw new McpError(ErrorCode.InvalidParams, `There is no prompt "${params.name}".`);
    return { description: prompt.description, messages: [{ role: 'user', content: { type: 'text', text: PROMPT } }] };
  });
  return server;
}
