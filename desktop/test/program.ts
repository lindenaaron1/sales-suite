import { _electron, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { product } from '../src/product.js'

const here = import.meta.dirname
export const windows = process.platform === 'win32'

export function programFile(): string {
  const given = process.env.PROGRAM ?? path.join(here, '../release', windows ? `win-unpacked/${product.title}.exe` : `mac${process.arch === 'arm64' ? '-arm64' : ''}/${product.title}.app`)
  return path.resolve(given.endsWith('.app') ? path.join(given, 'Contents/MacOS', product.title) : given)
}
/** Everything the program started has its file in here. */
export const programFolder = windows ? path.dirname(programFile()) : path.resolve(programFile(), '../../..')
export const resources = windows ? path.join(programFolder, 'resources') : path.join(programFolder, 'Contents/Resources')
/** Was the program put there by its installer (and not only built)? */
export const installed = () => (windows ? existsSync(path.join(programFolder, `Uninstall ${product.title}.exe`)) : programFolder.startsWith('/Applications/'))

/** What a person does in this program. Each program has its own file thing.ts with these. */
export interface Thing {
  /** What a person has to do in a new installation before the program shows its pages. Null: nothing. */
  firstStart: null | ((page: Page) => Promise<void>)
  /** Enters one thing and saves it. */
  save(page: Page, text: string): Promise<void>
  isThere(page: Page, text: string): Promise<boolean>
  /** Types something into a form key by key, as a person does, and does not save it. The page then holds typing that is not saved. */
  type(page: Page, text: string): Promise<void>
  /** Is what was typed still in its form? */
  typed(page: Page, text: string): Promise<boolean>
  /** Makes the program load data, or ends that. Null: this program never loads data. */
  loading: null | ((page: Page, on: boolean) => Promise<void>)
  /** A report as PDF, the way the pages get it. Null: this program prints nothing. */
  pdf: null | ((page: Page) => Promise<Buffer>)
  /** What this program asks on other computers by itself, and what the tests put in its place. Null: it asks nothing by itself. */
  outside: null | Outside
  /** How a person connects their own AI program. Null: this program has no such connection. */
  ai: null | {
    /** The line for a terminal, as the program's own page shows it to be copied. */
    line(page: Page): Promise<string>
    /** Does what an AI program does with the command in that line, and looks at the answers. */
    tried(page: Page, parts: string[]): Promise<void>
  }
  /** Only the small stand-in server can do these. A real program has null here. */
  standIn: null | {
    /** Asks the server from the page, which leaves a mark in the data folder: the proof that such a mark would be seen. */
    reach(page: Page, mark: string): Promise<void>
    /** The settings from outside that reached the server, and how its Node.js was started. */
    environment(page: Page): Promise<string[]>
    /** The time zone of the database. */
    zone(page: Page): Promise<string>
    /** What the database makes of UPPER('ü') and LOWER('Ü'). */
    letters(page: Page): Promise<{ upper: string; lower: string }>
  }
}

/**
 * A place on another computer that a program asks by itself, and its made-up copy on this computer. A test enters a
 * made-up name, and a made-up name must never reach the real place: so every start of the program gets the settings
 * that send it to the copy.
 */
export interface Outside {
  /** False: whoever runs the tests has given what the real place asks for, and nothing is made up. */
  readonly madeUp: boolean
  /** The name the tests enter. The made-up place must never hear another one. */
  readonly who: string
  /** Starts the made-up place. Gives the settings that send the program there. */
  start(): Promise<Record<string, string>>
  stop(): Promise<void>
  /** The port of the made-up place on this computer. */
  port(): number
  /** What the made-up place was asked so far, and under which name. */
  asked(): { what: string; who: string }[]
}
let outsideSettings: Record<string, string> = {}
/** Before the first test of a file: from now on every start of the program is sent to the made-up place. */
export async function openOutside(thing: Thing): Promise<void> { outsideSettings = await thing.outside?.start() ?? {} }
export async function closeOutside(thing: Thing): Promise<void> { await thing.outside?.stop(); outsideSettings = {} }

/** A folder whose name has a space and an accent, like the ones under C:\Users of many people. */
export const newDataFolder = () => realpathSync.native(mkdtempSync(path.join(tmpdir(), 'José Ruiz ')))
export const removeDataFolder = (folder: string) => rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 })

/**
 * The computer as it is without Docker: no Docker program is found, and Docker's own service would not be reached either.
 * With a made-up place for what the program asks outside, the settings that send it there are always among them.
 */
export function environment(more: Record<string, string> = {}): Record<string, string> {
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined))
  for (const name of Object.keys(env)) if (name.toLowerCase() === 'path') env[name] = env[name]!.split(path.delimiter).filter((part) => !/docker/i.test(part)).join(path.delimiter)
  return { ...env, DOCKER_HOST: 'tcp://127.0.0.1:9', ...more, ...outsideSettings }
}

export interface Told { message: string; detail?: string }

const written = (data: string) => {
  try { return readFileSync(path.join(data, 'logs', 'messages.log'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Told & { buttons?: string[] }) } catch { return [] }
}
/** Ends a program that was started plainly at once, like Windows does with `kill`: a Mac's program would first wait for the answer to its message. */
export const endPlain = (program: ChildProcess) => { program.kill('SIGKILL') }
/** Every message the program showed since this data folder was made: it writes each one down. */
export const messages = (data: string): Told[] => written(data).map(({ message, detail }) => ({ message, detail }))
export const lastMessage = (data: string) => messages(data).at(-1)?.message
/** The answers that the last message with these words offered. A message with one button only has none written down. */
export const answersOffered = (data: string, message: string) => written(data).findLast((one) => one.message === message)?.buttons ?? []

/**
 * How the message boxes of the program are answered instead of being shown. A number: the button at that place, for every box.
 * A list of words: for a box with that message, the button with these words; several of them are for the first, the second, …
 * time the box comes, and the last one stays. Every other box gets its first button.
 */
export type Answers = number | Record<string, string | string[]>
export const answerWith = (app: ElectronApplication, answers: Answers) =>
  app.evaluate(({ dialog }, given) => {
    const times = new Map<string, number>()
    const pick = (options: { message: string; buttons?: string[] }): number => {
      if (typeof given === 'number') return given
      const wanted = given[options.message]
      if (wanted === undefined) return 0
      const list = typeof wanted === 'string' ? [wanted] : wanted, time = times.get(options.message) ?? 0
      times.set(options.message, time + 1)
      const at = (options.buttons ?? []).indexOf(list[Math.min(time, list.length - 1)]!)
      // A button that is not offered is a fault of the program or of the test. The box then gets no answer at all, and the test sees it wait.
      if (at < 0) throw new Error(`"${options.message}" does not offer "${list[Math.min(time, list.length - 1)]}", only: ${(options.buttons ?? []).join(', ')}`)
      return at
    }
    dialog.showMessageBox = (async (...all: unknown[]) => ({ response: pick(all.at(-1) as { message: string }), checkboxChecked: false })) as unknown as typeof dialog.showMessageBox
    // The box that a page with typing waits for.
    dialog.showMessageBoxSync = ((...all: unknown[]) => pick(all.at(-1) as { message: string })) as unknown as typeof dialog.showMessageBoxSync
  }, answers)

/**
 * Starts the program. Its message boxes are answered as `answer` says instead of being shown.
 * Without a data folder it keeps its data where it does for a person who starts it from the Start menu.
 */
export async function start(data: string | null, { answer = 0, env = {}, args = [] }: { answer?: Answers; env?: Record<string, string>; args?: string[] } = {}): Promise<{ app: ElectronApplication }> {
  const app = await _electron.launch({ executablePath: programFile(), args: [...(data ? [`--user-data-dir=${data}`] : []), ...args], env: environment(env), timeout: 60_000 })
  await answerWith(app, answer)
  return { app }
}

/** From now on a link to outside opens nothing: its address is written into a file, one a line. */
export const outsideInto = (app: ElectronApplication, file: string) =>
  app.evaluate(({ shell }, to) => {
    const { appendFileSync } = process.getBuiltinModule('node:fs')
    shell.openExternal = async (url) => { appendFileSync(to, `${url}\n`) }
  }, file)

/** Starts the program as a double-click does, with nothing attached to it, and waits until that call ends. */
export const runPlain = (data: string, more: string[] = []) => spawnSync(programFile(), [`--user-data-dir=${data}`, ...more], { env: environment(), timeout: 300_000 })
/** The same without waiting. Its message boxes are really shown, and nobody clicks them: the caller ends it. */
export const startPlain = (data: string | null, more: string[] = [], errors: 'ignore' | 'pipe' = 'ignore'): ChildProcess => spawn(programFile(), [...(data ? [`--user-data-dir=${data}`] : []), ...more], { env: environment(), stdio: ['ignore', 'ignore', errors] })

const own = (page: Page) => page.url().startsWith(`http://127.0.0.1:${product.port}/`)
/** The window with the program's pages (the small start picture comes before it). */
export async function pages(app: ElectronApplication): Promise<Page> {
  for (const end = Date.now() + 200_000; Date.now() < end;) {
    const page = app.windows().find(own)
    if (page) { await page.waitForLoadState(); return page }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`The program's pages did not open. Its windows show: ${JSON.stringify(app.windows().map((w) => w.url().slice(0, 60)))}`)
}

/** Comes back when the program has ended. */
export function ended(app: ElectronApplication): Promise<void> {
  const child = app.process()
  return new Promise((resolve) => { if (child.exitCode !== null || child.signalCode !== null) resolve(); else child.once('exit', () => resolve()) })
}

export async function quit(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: a }) => { setTimeout(() => a.quit(), 10) })
  await ended(app)
}

/** Asks Windows something. The answer comes in UTF-8, so that names with accents arrive as they are. */
export const powershell = (script: string, env: Record<string, string> = {}) =>
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${script}`], { encoding: 'utf8', env: { ...process.env, ...env } })

/** The words that a command gets when a person puts this line into their terminal: PowerShell on Windows, the shell on a Mac. */
export function wordsOf(line: string): string[] {
  const command = /^\S+/.exec(line)![0]
  return windows
    ? JSON.parse(powershell(`function ${command} { ConvertTo-Json -Compress -InputObject @($args) }; ${line}`)) as string[]
    : execFileSync('/bin/sh', ['-c', `${command}() { for word in "$@"; do printf '%s\\n' "$word"; done; }; ${line}`], { encoding: 'utf8' }).split('\n').slice(0, -1)
}

/**
 * A file's name written out in full. Windows names a running program the way it was started, and the database's programs are
 * started by their short names (JOSRUI~1) when the folder's name has an accent.
 */
export const fullName = (file: string) => { if (!file.includes('~')) return file; try { return realpathSync.native(file) } catch { return file } }

/** Processes that run a file of the installed program: `<number> <file>`. */
export function processes(): string[] {
  const list = windows
    ? powershell('Get-CimInstance Win32_Process | Where-Object ExecutablePath | ForEach-Object { "$($_.ProcessId) $($_.ExecutablePath)" }')
    : execFileSync('ps', ['-axww', '-o', 'pid=,comm='], { encoding: 'utf8' })
  return list.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => `${numberOf(l)} ${fullName(fileOf(l))}`).filter((l) => fileOf(l).toLowerCase().startsWith(programFolder.toLowerCase()))
}
export const numberOf = (line: string) => Number(line.split(' ')[0])
export const fileOf = (line: string) => line.replace(/^\d+ /, '')

/**
 * The connections that processes of the installed program hold right now, each as `<number> <address> <port>` of the other end.
 * What the program's server and its jobs ask on another computer would be among them.
 */
export function connections(): string[] {
  const own = new Set(processes().map(numberOf))
  if (own.size === 0) return []
  if (windows) {
    return powershell('Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $_.State -ne "Listen" -and $_.State -ne "Bound" } | ForEach-Object { "$($_.OwningProcess) $($_.RemoteAddress) $($_.RemotePort)" }')
      .split(/\r?\n/).map((l) => l.trim()).filter((l) => l && own.has(numberOf(l)))
  }
  // lsof writes a line "p<number>" for each process and a line "n<this end>-><other end>" for each of its connections.
  const { stdout } = spawnSync('lsof', ['-nP', '-a', '-iTCP', '-sTCP:ESTABLISHED', '-p', [...own].join(','), '-Fpn'], { encoding: 'utf8' })
  const found: string[] = []
  let pid = ''
  for (const line of (stdout ?? '').split('\n')) {
    if (line.startsWith('p')) pid = line.slice(1)
    const other = line.startsWith('n') ? line.split('->')[1] : undefined
    const at = other?.lastIndexOf(':') ?? -1
    if (other && at > 0) found.push(`${pid} ${other.slice(0, at).replace(/^\[|\]$/g, '')} ${other.slice(at + 1)}`)
  }
  return found
}
/** Is the other end of such a connection on this computer? */
export const onThisComputer = (connection: string) => /^(127\.|::1$|::ffff:127\.)/.test(connection.split(' ')[1] ?? '')

/** Ends every process of the installed program at once, as a crash or a power cut does. */
export function endAll(list = processes()): void {
  for (const line of list) try { process.kill(numberOf(line), 'SIGKILL') } catch { /* it ended with the one before */ }
}

/** The names of all programs that run because this process started them, directly or through others (Windows). */
export function startedBy(pid: number): string[] {
  const all = powershell('Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name)" }').split(/\r?\n/).map((l) => l.trim().split(' ')).filter((p) => p.length >= 3)
  const found: string[] = [], seen = new Set([String(pid)])
  for (let wave = [String(pid)]; wave.length;) {
    const next = all.filter(([id, parent]) => wave.includes(parent!) && !seen.has(id!))
    for (const [id, , ...name] of next) { seen.add(id!); found.push(name.join(' ').toLowerCase()) }
    wave = next.map(([id]) => id!)
  }
  return found
}

/** The containers Docker runs now, or null when there is no Docker on this computer. Docker is asked with the settings of the test, not with those the program gets. */
export function containers(): string[] | null {
  const answer = spawnSync('docker', ['ps', '--no-trunc', '--format', '{{.ID}} {{.Image}} {{.Names}}'], { encoding: 'utf8', timeout: 30_000 })
  return answer.status === 0 ? answer.stdout.split(/\r?\n/).filter(Boolean).sort() : null
}

export async function menu(app: ElectronApplication, label: string): Promise<void> {
  await app.evaluate(({ Menu }, name) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => { for (const i of items) { if (i.label.startsWith(name)) return i; const f = i.submenu && find(i.submenu.items); if (f) return f } return undefined }
    const item = find(Menu.getApplicationMenu()!.items)
    if (!item) throw new Error(`No menu item ${name}`)
    setTimeout(() => item.click(), 0)
  }, label)
}

export const databaseLog = (data: string) => { try { return readFileSync(path.join(data, 'logs', 'database-server.log'), 'utf8') } catch { return '' } }
/** The last entry in the database's own log. A clean stop ends with "database system is shut down". */
export const lastDatabaseEntry = (data: string) => databaseLog(data).trim().split(/\r?\n/).at(-1) ?? ''

/**
 * Sends a window the message Windows sends when the person signs out or switches the computer off, and gives the window's answer.
 * 0x11 asks "may the session end?" (answer 0: not yet), 0x16 says that it ends.
 */
export function sessionMessage(handle: string, message: 0x11 | 0x16, first: 0 | 1): { taken: boolean; answer: number } {
  const type = 'Add-Type -Namespace Test -Name Window -MemberDefinition \'[DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr first, IntPtr second, uint flags, uint milliseconds, out IntPtr answer);\''
  const out = powershell(`${type}; $answer = [IntPtr]::Zero; $sent = [Test.Window]::SendMessageTimeout([IntPtr]${handle}, ${message}, [IntPtr]${first}, [IntPtr]0, 2, 60000, [ref]$answer); "$($sent.ToInt64()) $($answer.ToInt64())"`)
  const [sent, answer] = out.trim().split(' ').map(Number)
  return { taken: sent !== 0, answer: answer ?? 0 }
}

/** The handle of the window that shows the program's pages. */
export const windowHandle = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }, port) => {
    const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith(`http://127.0.0.1:${port}/`))
    if (!main) throw new Error('The window with the pages is not there')
    return main.getNativeWindowHandle().readBigUInt64LE(0).toString()
  }, product.port)
/** Is the window with the program's pages on the screen? */
export const windowShown = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }, port) => BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().startsWith(`http://127.0.0.1:${port}/`) && w.isVisible() && !w.isMinimized()), product.port)
/** Puts the window with the program's pages down into the taskbar or the Dock. */
export const minimizeWindow = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }, port) => { BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith(`http://127.0.0.1:${port}/`))?.minimize() }, product.port)
/** Is the program still running? */
export const alive = (app: ElectronApplication): boolean => {
  // After the end Playwright knows nothing of the process any more and throws.
  try { return app.process().exitCode === null && app.process().signalCode === null } catch { return false }
}
/** From now on the program's message boxes stay open, as with a person who is not there. */
export const answerNothing = (app: ElectronApplication) => app.evaluate(({ dialog }) => { dialog.showMessageBox = (() => new Promise(() => { /* never */ })) as unknown as typeof dialog.showMessageBox })
/** Does what a person does who clicks the X of the window. */
export const closeWindow = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }, port) => { BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith(`http://127.0.0.1:${port}/`))?.close() }, product.port)
