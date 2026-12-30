import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { connect } from 'node:net'
import path from 'node:path'
import { promisify } from 'node:util'
import { product } from './product.js'
import { brokenPart, needParts, POWERSHELL_FILE, type DataPlaces, type programPlaces } from './places.js'
import { openLog, wait } from './run.js'

const ask = promisify(execFile)
export const address = `http://127.0.0.1:${product.port}`
export interface Health { ok: boolean; app?: string; version?: string; busy?: boolean; busyText?: string | null; /** Why the long work ended before its end, as a sentence for the person. */ problem?: string | null }

/** The servers this program has made. One that runs tells its own window program more than it tells a page. */
const own = new Set<Server>()

export async function health(timeout = 4000): Promise<Health | null> {
  try {
    // The token goes only to a server that this program started itself, never to whatever else answers at the address.
    const mine = [...own].find((one) => one.running)
    const answer = await fetch(`${address}/api/health`, { ...(mine && { headers: { 'x-desktop-token': mine.token } }), signal: AbortSignal.timeout(timeout) })
    return answer.ok ? ((await answer.json()) as Health) : null
  } catch {
    return null
  }
}

export function portInUse(port = product.port): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port })
    const done = (used: boolean) => { socket.destroy(); resolve(used) }
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
    socket.setTimeout(2000, () => done(false))
  })
}

/** The program that listens on a port: its name and its file. Null when the computer doesn't tell. */
export async function programOnPort(port = product.port): Promise<{ name: string; file: string } | null> {
  try {
    if (process.platform === 'win32') {
      const script = `$p = Get-Process -Id (Get-NetTCPConnection -State Listen -LocalPort ${port} -ErrorAction Stop | Select-Object -First 1).OwningProcess; 'name ' + [uri]::EscapeDataString([string]$p.ProcessName); 'file ' + [uri]::EscapeDataString([string]$p.Path)`
      const { stdout } = await ask(POWERSHELL_FILE, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 30_000 })
      const part = (name: string) => decodeURIComponent(new RegExp(`^${name} (.*)$`, 'm').exec(stdout)?.[1]?.trim() ?? '')
      return part('name') ? { name: part('name'), file: part('file') } : null
    }
    const { stdout } = await ask('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'], { timeout: 15_000 })
    const name = /^c(.+)$/m.exec(stdout)?.[1], pid = /^p(\d+)$/m.exec(stdout)?.[1]
    if (!name) return null
    const file = pid ? (await ask('ps', ['-ww', '-o', 'comm=', '-p', pid], { timeout: 15_000 }).catch(() => ({ stdout: '' }))).stdout.trim() : ''
    return { name, file }
  } catch {
    return null
  }
}

const real = (file: string) => { try { return realpathSync.native(file) } catch { return file } }
export const sameFile = (a: string, b: string) => a !== '' && real(a).replaceAll('\\', '/').toLowerCase() === real(b).replaceAll('\\', '/').toLowerCase()

const askToStop = (token: string) =>
  fetch(`${address}/api/shutdown`, { method: 'POST', headers: { 'x-desktop-token': token }, signal: AbortSignal.timeout(10_000) }).then((a) => a.ok, () => false)

/** Settings meant for another PostgreSQL, another Node.js, the window program, or for the encryption library that the server and the database tools load. */
export const NOT_PASSED_ON = /^(PG|NODE_|ELECTRON_|npm_|OPENSSL_|SSL_CERT_)/i

/**
 * What the server gets from the person's settings: everything except settings that would change how the server
 * reaches its own database, which code it loads or how it checks certificates.
 */
export function serverEnvironment(from: NodeJS.ProcessEnv, own: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(from)) if (value !== undefined && !NOT_PASSED_ON.test(name)) env[name] = value
  return { ...env, ...own, NODE_ENV: 'production' }
}

/** Settings that send the server to a stand-in on this computer instead of the real place. They are for tests only, so each start writes them down. */
export const testSettings = (env: NodeJS.ProcessEnv) => Object.keys(env).filter((name) => /_TEST_ADDRESS$/.test(name) && env[name]).sort()

/** The server did not start. `why` is what its log tells about the reason. */
export class ServerDown extends Error {
  readonly why: 'unknown' | 'address' | 'newer'
  constructor(message: string, why: 'unknown' | 'address' | 'newer') {
    super(message)
    this.why = why
  }
}

/**
 * What the server wrote about a start that failed, as far as the window program can tell the person something better than
 * "it did not start": the data belongs to a newer version (the server's own sentence), or the computer does not give the address.
 */
export function reasonIn(log: string): { why: 'newer'; sentence: string } | { why: 'address' } | null {
  const lines = log.split(/\r?\n/).filter(Boolean).reverse()
  for (const line of lines) {
    let why: unknown = null
    try { why = (JSON.parse(line) as { why?: unknown } | null)?.why } catch { /* not every line is JSON */ }
    if (typeof why === 'string' && why.length < 400 && /^This data was last used by a newer version of /.test(why)) return { why: 'newer', sentence: why }
  }
  // "In use" is another program. "No permission" for an address on this computer is the computer keeping the port for something else.
  if (lines.some((line) => /\bEADDRINUSE\b|\blisten EACCES\b/.test(line) || (/"code":"EACCES"/.test(line) && /node:net/.test(line)))) return { why: 'address' }
  return null
}

/** What was added to a file from a place on, at most the last part of it. */
function addedTo(file: string, from: number, most = 200_000): string {
  let handle: number | null = null
  try {
    handle = openSync(file, 'r')
    const size = fstatSync(handle).size, start = Math.max(from, size - most)
    if (size <= start) return ''
    const part = Buffer.alloc(size - start)
    return part.subarray(0, readSync(handle, part, 0, part.length, start)).toString('utf8')
  } catch {
    return ''
  } finally {
    if (handle !== null) closeSync(handle)
  }
}

export class Server {
  readonly token = randomBytes(32).toString('hex')
  readonly #places: DataPlaces
  readonly #program: ReturnType<typeof programPlaces>
  #child: ChildProcess | null = null
  /** Called when the server ends without having been asked to. */
  onCrash: (code: number | null) => void = () => {}

  constructor(program: ReturnType<typeof programPlaces>, places: DataPlaces) {
    this.#program = program
    this.#places = places
    own.add(this)
  }

  get log() { return path.join(this.#places.logs, 'server.log') }
  get running() { return this.#child !== null && this.#child.exitCode === null }

  /**
   * Starts the program of a computer that joined a team, in the place of the server: a small door at the same address, which
   * passes everything on to the team's main computer. It needs no database. It answers at once, also while the main computer is away.
   */
  async join(joinedFile: string): Promise<void> {
    mkdirSync(this.#places.logs, { recursive: true })
    writeFileSync(this.#places.running, JSON.stringify({ token: this.token }), { mode: 0o600 })
    const env = serverEnvironment(process.env, {
      PORT: String(product.port), JOINED_FILE: joinedFile, DESKTOP_TOKEN: this.token,
      ...(existsSync(this.#program.mcp) ? { MCP_NODE: this.#program.node, MCP_SCRIPT: this.#program.mcp } : {}),
    })
    const out = openLog(this.log)
    let child: ChildProcess
    try { child = spawn(this.#program.node, [this.#program.server, 'join'], { cwd: this.#places.folder, env, stdio: ['ignore', out, out], windowsHide: true }) } finally { closeSync(out) }
    this.#child = child
    let ended = false, ready = false
    child.once('error', () => { ended = true })
    child.once('exit', (code) => {
      ended = true
      if (this.#child === child) { this.#child = null; if (ready) this.onCrash(code) }
    })
    for (const end = Date.now() + 60_000; Date.now() < end && !ended; await wait(150)) {
      const now = await health() as (Health & { joined?: boolean }) | null
      if (now?.app === product.name && now.joined === true) { ready = true; return }
    }
    if (this.#child === child) this.#child = null
    if (!ended) child.kill('SIGKILL')
    throw new ServerDown(`The connection to your team could not be started. Start ${product.title} again. (For whoever helps: the log is ${this.log}.)`, 'unknown')
  }

  /**
   * Ends the server of an earlier run whose window was killed. Gives false when the port still belongs to somebody else.
   * The old run's token goes only to this program's own server, never to another program that happens to listen there.
   */
  async clearPort(): Promise<boolean> {
    if (!(await portInUse())) return true
    try {
      const { token } = JSON.parse(readFileSync(this.#places.running, 'utf8')) as { token: string }
      const listener = await programOnPort()
      if (!listener || !sameFile(listener.file, this.#program.node)) return false
      if (!(await askToStop(token))) return false
    } catch {
      return false
    }
    for (let i = 0; i < 120; i++) {
      if (!(await portInUse())) return true
      await wait(500)
    }
    return false
  }

  /** Starts the server and waits until its pages can be used. */
  async start(databaseUrl: string, pdfPrinterUrl: string): Promise<void> {
    needParts([this.#program.node, this.#program.server], product.title)
    mkdirSync(this.#places.server, { recursive: true })
    writeFileSync(this.#places.running, JSON.stringify({ token: this.token }), { mode: 0o600 })
    const env = serverEnvironment(process.env, {
      HOST: '127.0.0.1', PORT: String(product.port), DATABASE_URL: databaseUrl, DATA_FOLDER: this.#places.server, WEB_FOLDER: this.#program.web,
      DESKTOP_TOKEN: this.token, PDF_PRINTER_URL: pdfPrinterUrl,
      ...(existsSync(this.#program.mcp) ? { MCP_NODE: this.#program.node, MCP_SCRIPT: this.#program.mcp } : {}),
    })
    const out = openLog(this.log)
    for (const name of testSettings(env)) {
      writeSync(out, `${JSON.stringify({ at: new Date().toISOString(), level: 'warn', message: `The setting ${name} is on: it is for tests only. ${product.title} asks ${String(env[name]).slice(0, 200)} instead of the real place.` })}\n`)
    }
    const logged = fstatSync(out).size
    // The certificates the computer trusts count too: firms that inspect connections install their own there.
    let child: ChildProcess
    try { child = spawn(this.#program.node, ['--use-system-ca', this.#program.server], { cwd: this.#places.server, env, stdio: ['ignore', out, out], windowsHide: true }) }
    catch (error) { throw new Error(brokenPart(this.#program.node, product.title), { cause: error }) } finally { closeSync(out) }
    this.#child = child
    let ended = false, blocked = false
    child.once('error', () => { ended = true; blocked = true })
    child.once('exit', (code) => {
      ended = true
      if (this.#child === child) { this.#child = null; if (ready) this.onCrash(code) }
    })
    let ready = false
    // A new version may change a large database at its first start, so there is plenty of time as long as the server runs.
    for (const end = Date.now() + 30 * 60_000; Date.now() < end; await wait(150)) {
      if (ended) break
      if ((await health())?.app === product.name) { ready = true; return }
    }
    if (this.#child === child) this.#child = null
    if (!ended) child.kill('SIGKILL')
    if (blocked) throw new Error(brokenPart(this.#program.node, product.title))
    const reason = reasonIn(addedTo(this.log, logged)), help = `(For whoever helps: the log is ${this.log}.)`
    if (reason?.why === 'newer') throw new ServerDown(reason.sentence, 'newer')
    if (reason?.why === 'address') throw new ServerDown(`${product.title} can't use the address it needs on this computer (port ${product.port}). Another program uses it, or ${process.platform === 'win32' ? 'Windows' : 'the computer'} keeps it for something else. Restart the computer, then start ${product.title} again. ${help}`, 'address')
    throw new ServerDown(`The program's server did not start. Start ${product.title} again. ${help}`, 'unknown')
  }

  /** Ends the server without asking it, when there is no time left to wait for it. */
  endAtOnce(): void {
    const child = this.#child
    this.#child = null
    if (child && child.exitCode === null) child.kill('SIGKILL')
    rmSync(this.#places.running, { force: true })
  }

  async stop(): Promise<void> {
    const child = this.#child
    this.#child = null
    if (child && child.exitCode === null) {
      const gone = new Promise<void>((resolve) => { child.once('exit', () => resolve()) })
      await askToStop(this.token)
      await Promise.race([gone, wait(45_000)])
      if (child.exitCode === null) child.kill('SIGKILL')
    }
    // Nothing started here yet, but a copy whose window was killed may have left its server behind: that one ends too.
    // While it still holds the port its token stays, the only thing that can end it: the next start tries again.
    if (!child && existsSync(this.#places.running) && !(await this.clearPort().catch(() => false))) return
    rmSync(this.#places.running, { force: true })
  }
}
