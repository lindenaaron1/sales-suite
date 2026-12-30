import { execFileSync, spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { addLine, configPart, configText, isWindows, lineOf, partsOf, quoted } from '../src/settings/commands';

const WINDOWS_COMMAND = { node: 'C:\\Users\\Pat Lee\\AppData\\Local\\Programs\\Sales Suite\\Sales Suite.exe', script: 'C:\\Users\\Pat Lee\\AppData\\Local\\Programs\\Sales Suite\\resources\\mcp.mjs' };
const WINDOWS = partsOf(WINDOWS_COMMAND);
const MAC_COMMAND = { node: '/Applications/Sales Suite.app/Contents/MacOS/Sales Suite', script: "/Users/pat/Pat's files/mcp.mjs" };
const MAC = partsOf(MAC_COMMAND);
const PLAIN = partsOf({ node: '/usr/bin/node', script: '/opt/sales-suite/mcp.mjs' });
const DOCKER = partsOf(null);
const EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';

describe('the line for a terminal', () => {
  it('puts a path with spaces between quotes, as each system wants them', () => {
    expect(addLine('claude mcp add --scope user', WINDOWS, true)).toBe('claude mcp add --scope user sales-suite "--" "C:\\Users\\Pat Lee\\AppData\\Local\\Programs\\Sales Suite\\Sales Suite.exe" "C:\\Users\\Pat Lee\\AppData\\Local\\Programs\\Sales Suite\\resources\\mcp.mjs"');
    expect(addLine('claude mcp add --scope user', MAC, false)).toBe(`claude mcp add --scope user sales-suite -- '/Applications/Sales Suite.app/Contents/MacOS/Sales Suite' '/Users/pat/Pat'\\''s files/mcp.mjs'`);
    expect(addLine('grok mcp add', PLAIN, false)).toBe('grok mcp add sales-suite -- /usr/bin/node /opt/sales-suite/mcp.mjs');
  });
  it('starts the connection inside the container when the program runs in Docker, in the way of the computer around it', () => {
    expect(addLine('codex mcp add', DOCKER, false)).toBe('codex mcp add sales-suite -- docker exec -i sales-suite node /app/mcp.mjs');
    // PowerShell swallows the bare dashes.
    expect(addLine('codex mcp add', DOCKER, isWindows(null, EDGE))).toBe('codex mcp add sales-suite "--" docker exec -i sales-suite node /app/mcp.mjs');
  });
  it('knows a computer with Windows by its paths, or by the browser when there are none', () => {
    expect([WINDOWS_COMMAND, { node: '\\\\server\\share\\node.exe', script: 'mcp.mjs' }, MAC_COMMAND].map((c) => isWindows(c, SAFARI))).toEqual([true, true, false]);
    expect([isWindows(MAC_COMMAND, EDGE), isWindows(null, EDGE), isWindows(null, SAFARI)]).toEqual([false, true, false]);
  });
  it('leaves nothing for the terminal to read', () => {
    expect(['a b', '$HOME', '`x`', 'a;b', 'a&b'].map((p) => quoted(p, false))).toEqual(["'a b'", "'$HOME'", "'`x`'", "'a;b'", "'a&b'"]);
  });
  it.skipIf(spawnSync('sh', ['-c', 'exit 0']).status !== 0)('comes back from a real terminal as the same parts', () => {
    for (const parts of [MAC, PLAIN, ['/a b/$HOME/`x`/"y"', "it's"]]) {
      const back = execFileSync('sh', ['-c', `printf '%s\\n' ${lineOf(parts, false)}`], { encoding: 'utf8' });
      expect(back.trimEnd().split('\n')).toEqual(parts);
    }
  });
});

describe('the text for a settings file', () => {
  it('is JSON that holds the same parts', () => {
    for (const parts of [WINDOWS, MAC, DOCKER]) {
      const [command, ...args] = parts;
      expect(JSON.parse(configText(parts))).toEqual({ mcpServers: { 'sales-suite': { command, args } } });
      expect(JSON.parse(`{${configPart(parts)}}`)).toEqual({ 'sales-suite': { command, args } });
    }
  });
});
