import type { AiView } from '../../../packages/platform/src/api.js';

/** The name of the connection in every AI program. */
export const CONNECTION = 'sales-suite';
/** What starts the connection when Sales Suite runs in Docker. Its server doesn't know the paths of the computer around it. */
export const IN_DOCKER: readonly string[] = ['docker', 'exec', '-i', 'sales-suite', 'node', '/app/mcp.mjs'];

/** The program and what follows it, one part each. */
export const partsOf = (command: AiView['command']): readonly string[] => (command ? [command.node, command.script] : IN_DOCKER);

/** The computer the lines are for. A path of Windows starts with a drive or a network name; the command for Docker has none, and there the browser knows. */
export const isWindows = (command: AiView['command'], browser: string): boolean => (command ? partsOf(command).some((p) => /^[a-z]:[\\/]|^\\\\/i.test(p)) : /Win/i.test(browser));

const PLAIN = /^[A-Za-z0-9_\-./:=@%+,]+$/;
/** One word for a terminal, whatever is in it. */
export function quoted(part: string, windows: boolean): string {
  if (PLAIN.test(part)) return part;
  // PowerShell, the command prompt and Git Bash all take a path between double quotes as it is.
  return windows ? `"${part}"` : `'${part.replaceAll("'", `'\\''`)}'`;
}

/** The whole command on one line. */
export const lineOf = (parts: readonly string[], windows: boolean): string => parts.map((p) => quoted(p, windows)).join(' ');

/** What the connection is told beside its command, such as the key of a person in a team. */
export type Told = Readonly<Record<string, string>>;
/** In a team: the key that says who the AI works for, and where the program is when that is not this computer. */
export const KEY = 'SALES_SUITE_KEY';
export const ADDRESS = 'SALES_SUITE_URL';
/** Where the connection looks for the program when it is told nothing. */
const USUAL_ADDRESS = 'http://127.0.0.1:4620';
/** What the connection of a person in a team has to be told. The address only where it isn't the usual one. */
export const toldOf = (key: string, origin: string): Told => ({ [KEY]: key, ...(origin !== USUAL_ADDRESS && { [ADDRESS]: origin }) });
const NOTHING: Told = {};
/** `--env NAME=value`, one for each. */
export const toldLine = (told: Told, flag: string, windows: boolean): string => Object.entries(told).map(([name, value]) => `${flag} ${quoted(`${name}=${value}`, windows)}`).join(' ');

/** For a program that is told in a terminal: `claude mcp add sales-suite -- ...`. `after` comes behind the name. */
export function addLine(start: string, parts: readonly string[], windows: boolean, after = ''): string {
  // PowerShell swallows two bare dashes in front of a program that npm installed.
  return `${start} ${CONNECTION} ${after ? `${after} ` : ''}${windows ? '"--"' : '--'} ${lineOf(parts, windows)}`;
}

const entryOf = ([command = '', ...args]: readonly string[], told: Told): object => ({ command, args, ...(Object.keys(told).length > 0 && { env: told }) });
export function configText(parts: readonly string[], told: Told = NOTHING): string {
  return JSON.stringify({ mcpServers: { [CONNECTION]: entryOf(parts, told) } }, null, 2);
}

/** For a file that has servers already: only the part that comes inside its `mcpServers`. */
export function configPart(parts: readonly string[], told: Told = NOTHING): string {
  return `"${CONNECTION}": ${JSON.stringify(entryOf(parts, told), null, 2)}`;
}

export const HOME_PAGE = 'https://github.com/lindenaaron1/sales-suite';
export const GUIDE = `${HOME_PAGE}/blob/main/AI-GUIDE.md`;
export const SERVER_GUIDE = `${HOME_PAGE}/blob/main/AWS-GUIDE.md`;
export const DESKTOP_FILE = `${HOME_PAGE}/releases/latest/download/sales-suite.mcpb`;

export const FIRST_WORDS = 'Use sales-suite and help me build my own CRM.';
