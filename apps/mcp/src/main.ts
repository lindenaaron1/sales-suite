import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { PlainError, programKey, programUrl } from './program.js';
import { makeServer } from './server.js';

declare const SALES_SUITE_VERSION: string;

// Only messages of the protocol may go to the standard output. Whatever else is written goes beside it.
console.log = console.info = console.debug = console.error;

try {
  const key = programKey(process.env['SALES_SUITE_KEY']);
  // The key is kept in this one place from here on: nothing that reads the environment later finds it there.
  delete process.env['SALES_SUITE_KEY'];
  const server = makeServer({ url: programUrl(process.env['SALES_SUITE_URL'], key), key, version: typeof SALES_SUITE_VERSION === 'string' ? SALES_SUITE_VERSION : '0.0.0' });
  await server.connect(new StdioServerTransport());
  // The AI program is gone.
  process.stdin.once('end', () => process.exit(0));
} catch (error) {
  console.error(error instanceof PlainError ? error.message : error);
  process.exitCode = 1;
}
