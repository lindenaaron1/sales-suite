import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Everything the server is told from outside. */
export interface ServerSettings {
  readonly host: string;
  readonly port: number;
  /** SECRET: it holds the password of the database. */
  readonly databaseUrl: string;
  /** Holds the key of the encrypted fields, the files people add, imports and exports. */
  readonly dataFolder: string;
  /** Where the daily backups go when the setup of a server says it. Null: it is chosen on the page of the team. */
  readonly backupFolder: string | null;
  /** A team reaches this server over the internet. */
  readonly teamServer: boolean;
  /** Where a team opens this server, such as `https://crm.example.com`, without a slash at the end. Null on a server that is not one for a team. */
  readonly publicAddress?: string | null;
  /** The built pages. */
  readonly webFolder: string;
  /** SECRET: what the desktop program sends to stop this server. Null: nobody can stop it over the network. */
  readonly desktopToken: string | null;
  /** How an AI program starts the connection to this program. */
  readonly aiCommand: { readonly node: string; readonly script: string } | null;
}

type Env = Readonly<Record<string, string | undefined>>;

/** The built connection stands beside the folder of the built server. In a container its path is of no use to the computer around it. */
function besideServer(here: string, exists: (path: string) => boolean): ServerSettings['aiCommand'] {
  const script = join(fileURLToPath(new URL('.', here)), '..', 'mcp.mjs');
  return !exists('/.dockerenv') && exists(script) ? { node: process.execPath, script } : null;
}

/** The address of a server for a team: https, a host, perhaps a port, and nothing else. Null for anything else. */
function siteOf(typed: string | null): string | null {
  if (typed === null || !URL.canParse(typed)) return null;
  const { protocol, username, password, pathname, search, hash, origin } = new URL(typed);
  return protocol === 'https:' && username === '' && password === '' && pathname === '/' && search === '' && hash === '' && !typed.includes('?') && !typed.includes('#') ? origin : null;
}

/** Reads the settings and names every one that is missing or not usable, never a value. */
export function settingsFrom(env: Env, here = import.meta.url, exists: (path: string) => boolean = existsSync): ServerSettings {
  const text = (name: string): string | null => env[name]?.trim() || null;
  const wrong: string[] = [];
  const port = Number(text('PORT') ?? 4620);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) wrong.push('PORT');
  const databaseUrl = text('DATABASE_URL') ?? '';
  if (!/^postgres(ql)?:\/\//.test(databaseUrl)) wrong.push('DATABASE_URL');
  const teamServer = text('TEAM_SERVER') === '1';
  // A team signs in over the internet, so its server has one address, and that address is https. Without it the server does not start.
  const publicAddress = teamServer ? siteOf(text('PUBLIC_ADDRESS')) : null;
  if (teamServer && publicAddress === null) wrong.push('PUBLIC_ADDRESS');
  if (wrong.length > 0) throw new Error(`These settings are missing or not usable: ${wrong.join(', ')}.`);
  const [node, script] = [text('MCP_NODE'), text('MCP_SCRIPT')];
  return {
    host: text('HOST') ?? '127.0.0.1', port, databaseUrl, dataFolder: resolve(text('DATA_FOLDER') ?? 'data'),
    backupFolder: text('BACKUP_FOLDER') && resolve(text('BACKUP_FOLDER')!), teamServer, publicAddress,
    webFolder: resolve(text('WEB_FOLDER') ?? join(fileURLToPath(new URL('.', here)), '..', 'web')),
    desktopToken: text('DESKTOP_TOKEN'), aiCommand: node && script ? { node, script } : besideServer(here, exists),
  };
}
