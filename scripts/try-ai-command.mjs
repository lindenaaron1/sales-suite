// Starts a command that connects an AI, says what an AI program says first, and looks at the answers: 25 tools, and the app Sales.
// It needs no packages, so it also runs where only Node.js is, for example against a server over ssh:
//   node scripts/try-ai-command.mjs docker exec -i sales-suite node /app/mcp.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** How many tools the connection has. */
export const TOOLS = 25;

/** `parts`: the command and its arguments. Gives the names of the tools and what `list_apps` said, or throws with the reason. */
export function tryAiCommand(parts, { name = 'try-ai-command', env = process.env, timeout = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const [command, ...args] = parts;
    const child = spawn(command, args, { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let rest = '', beside = '', over = false;
    const answers = new Map();
    const end = (error, value) => {
      if (over) return;
      over = true;
      clearTimeout(late);
      child.stdin.end();
      // A connection that is closed ends by itself. One that does not is ended here.
      const kill = setTimeout(() => child.kill(), 5_000);
      if (child.exitCode !== null || child.pid === undefined) clearTimeout(kill); else child.once('exit', () => clearTimeout(kill));
      if (error) reject(new Error(beside.trim() ? `${error}\nIt wrote beside: ${beside.trim().slice(-2000)}` : error)); else resolve(value);
    };
    const late = setTimeout(() => end(`No full answer after ${timeout / 1000} seconds.`), timeout);
    const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
    let last = 0;
    const ask = (method, params) => new Promise((done) => { const id = ++last; answers.set(id, done); send({ id, method, params }); });
    child.once('error', (error) => end(`The command could not be started: ${error.message}`));
    child.once('exit', (code) => end(`The command ended with ${code} before it had answered.`));
    child.stdin.on('error', () => undefined);
    child.stderr.setEncoding('utf8').on('data', (text) => { beside += text; });
    child.stdout.setEncoding('utf8').on('data', (text) => {
      const lines = (rest + text).split('\n');
      rest = lines.pop();
      for (const line of lines.filter((one) => one.trim())) {
        let said;
        // Anything else on this channel breaks a real AI program too.
        try { said = JSON.parse(line); } catch { end(`This is no message of the protocol: ${line.slice(0, 300)}`); return; }
        const done = answers.get(said.id);
        if (!done || said.method) continue;
        answers.delete(said.id);
        if (said.error) end(`It refused: ${said.error.message}`); else done(said.result);
      }
    });
    void (async () => {
      await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '1.0.0' } });
      send({ method: 'notifications/initialized' });
      const { tools } = await ask('tools/list', {});
      const answer = await ask('tools/call', { name: 'list_apps', arguments: {} });
      const apps = answer.content?.[0]?.text ?? '';
      if (answer.isError) end(`list_apps was refused: ${apps}`); else end(null, { tools: tools.map((tool) => tool.name), apps });
    })();
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const parts = process.argv.slice(2);
  try {
    if (!parts.length) throw new Error('Give the command, for example: node scripts/try-ai-command.mjs docker exec -i sales-suite node /app/mcp.mjs');
    const { tools, apps } = await tryAiCommand(parts);
    if (tools.length !== TOOLS) throw new Error(`Expected ${TOOLS} tools, got ${tools.length}: ${tools.join(', ')}`);
    if (!/\bSales\b/.test(apps)) throw new Error(`list_apps does not name the app Sales: ${apps}`);
    console.log(`The AI command answers: ${tools.length} tools, and list_apps names Sales.`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
