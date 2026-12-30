import { execFileSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'

const exe = process.platform === 'win32' ? '.exe' : ''

/** With its whole path: Windows looks for a bare name in the current folder first, where another program could have it. */
export const POWERSHELL_FILE = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

/** Where the parts of the installed program are. */
export function programPlaces(resources: string) {
  const runtime = path.join(resources, 'runtime')
  return {
    node: path.join(runtime, 'node', `node${exe}`),
    postgresBin: path.join(runtime, 'postgres', 'bin'),
    postgresShare: path.join(runtime, 'postgres', 'share'),
    server: path.join(resources, 'program', 'server', 'server.mjs'),
    web: path.join(resources, 'program', 'web'),
    mcp: path.join(resources, 'program', 'mcp.mjs'),
    licences: path.join(resources, 'licences'),
    logo: path.join(resources, 'logo.png'),
  }
}

/** Where the person's own data is. Nothing of it is in the installation folder. */
export function dataPlaces(folder: string) {
  return {
    folder,
    database: path.join(folder, 'database'),
    password: path.join(folder, 'database-password'),
    server: path.join(folder, 'data'),
    logs: path.join(folder, 'logs'),
    running: path.join(folder, 'running.json'),
    /** Which team this program has joined. While it is there, the program shows that team's data, and its own rests. */
    joined: path.join(folder, 'joined.json'),
    /** While it is there, everything the pages kept is deleted before a page is shown again. */
    forget: path.join(folder, 'forget-pages'),
    window: path.join(folder, 'window.json'),
    /** The version of the program that used this data last. */
    version: path.join(folder, 'version.json'),
    /** Which databases were put aside, until the person has been told. */
    aside: path.join(folder, 'put-aside.json'),
    /** Every message the program showed, for whoever helps and for the tests. */
    messages: path.join(folder, 'logs', 'messages.log'),
  }
}
export type DataPlaces = ReturnType<typeof dataPlaces>

/** What the program's parts need to run. A virus scanner may take one away, and then only installing again helps, not another database. */
export const brokenPart = (file: string, title: string) =>
  `A part of ${title} is missing or may not run: ${file}. A virus scanner may have removed or blocked it. Install ${title} again over the old one. Your data stays.`
export function needParts(files: string[], title: string): void { for (const file of files) if (!existsSync(file)) throw new Error(brokenPart(file, title)) }

/** Do two paths name the same place, whatever the slashes, the capitals and a slash at the end? (Only by their words: neither has to be there.) */
export const sameName = (a: string, b: string) => path.relative(a.toLowerCase(), b.toLowerCase()) === ''

// eslint-disable-next-line no-control-regex
export const onlyPlainLetters = (text: string) => /^[\x00-\x7f]*$/.test(text)
/** Can the database open a folder of this name? Only on Windows do letters outside the English alphabet stand in the way. */
export const databaseCanOpen = (folder: string) => process.platform !== 'win32' || onlyPlainLetters(folder)
const known = new Map<string, string>()
/** The full, real name of a file or folder, whichever of its names it is asked by. */
const realName = (file: string) => { try { return realpathSync.native(file).toLowerCase() } catch { return null } }

/**
 * PostgreSQL's Windows programs can't open a path with letters outside the computer's own code page.
 * Windows keeps a short name without such letters for every folder, so they get that one.
 * The answer is remembered, because asking Windows takes about a second. A short name can pass to another folder
 * when folders are renamed, so a remembered one is used only while it still leads to the same folder.
 */
export function plainPath(full: string): string {
  if (process.platform !== 'win32' || onlyPlainLetters(full) || !existsSync(full)) return full
  const before = known.get(full)
  if (before && realName(before) !== null && realName(before) === realName(full)) return before
  let plain = full
  try {
    const script = '$f = New-Object -ComObject Scripting.FileSystemObject; $p = $env:LONG_PATH; if (Test-Path -LiteralPath $p -PathType Container) { $f.GetFolder($p).ShortPath } else { $f.GetFile($p).ShortPath }'
    const short = execFileSync(POWERSHELL_FILE, ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...process.env, LONG_PATH: full }, encoding: 'utf8', windowsHide: true, timeout: 20_000 }).trim()
    if (short && existsSync(short)) plain = short
  } catch { /* the long name is tried as it is */ }
  if (onlyPlainLetters(plain)) known.set(full, plain)
  return plain
}

/**
 * What to tell the person when a folder has no name the database can open (a drive that keeps no short names).
 * A folder outside the person's own one is open to everybody who signs in to the computer, so the advice says that too.
 */
export const noPlainName = (folder: string, title: string) =>
  `The database can't open the folder "${folder}": its name has letters outside the English alphabet, and this drive keeps no short names for folders. Start ${title} with a data folder whose name has only English letters: add --user-data-dir="C:\\${title} data" to the shortcut you start it with. Other people who sign in to this computer can open such a folder and read your data there. If that matters, let only yourself open it: right-click the folder, Properties, Security.`
