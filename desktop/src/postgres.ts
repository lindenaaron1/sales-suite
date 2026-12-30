import { execFile, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import path from 'node:path'
import { promisify } from 'node:util'
import { rename } from './backup.js'
import { product } from './product.js'
import { brokenPart, databaseCanOpen, needParts, noPlainName, plainPath, POWERSHELL_FILE, type DataPlaces } from './places.js'
import { run, runNow, trimLog, wait } from './run.js'

const USER = 'suite'
const exe = process.platform === 'win32' ? '.exe' : ''
const ask = promisify(execFile)

/**
 * English messages, so that a log can be read by whoever helps. And no setting of another PostgreSQL on this computer,
 * nor one that makes the encryption library load a settings file of somebody else.
 */
export const environment = (from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...from, LC_ALL: 'C', LANG: 'C' }
  for (const name of Object.keys(env)) if (/^(PG|OPENSSL_|SSL_CERT_)/i.test(name)) delete env[name]
  return env
}

/**
 * The language rules of a new database. Text is UTF-8 and is sorted byte by byte, the same on every computer. Which letter is
 * the capital of which is taken from a UTF-8 set of rules that every computer of its kind has: with the plain rules "ü" would
 * have no capital letter. The name of that set is all that differs between Windows and a Mac.
 */
export const languageOfNewDatabase = (platform: NodeJS.Platform = process.platform) => ['-E', 'UTF8', '--locale=C', `--lc-ctype=${platform === 'win32' ? 'en-US' : 'en_US.UTF-8'}`]

/** The database could not be started or stopped. The message says in plain words what to do. */
export class DatabaseDown extends Error {}

/** The computer's time zone, if the database knows it by this name. */
export function zoneForDatabase(share: string, zone: string = Intl.DateTimeFormat().resolvedOptions().timeZone): string | null {
  if (!zone || !/^[A-Za-z0-9_+\-/]+$/.test(zone) || zone.includes('..')) return null
  return ['timezone', 'postgresql/timezone'].some((folder) => existsSync(path.join(share, folder, ...zone.split('/')))) ? zone : null
}

/**
 * The whole settings file of the database. It is written at each start, so nothing a restored backup
 * or anybody else put into the database's folder can change how the database runs.
 */
export function databaseSettings(values: Record<string, string>, timeZone: string | null = null): string {
  const all: Record<string, string> = {
    listen_addresses: '127.0.0.1',
    unix_socket_directories: '',
    password_encryption: 'scram-sha-256',
    max_connections: '40',
    log_min_messages: 'warning',
    datestyle: 'iso, mdy',
    lc_messages: 'C',
    lc_monetary: 'C',
    lc_numeric: 'C',
    lc_time: 'C',
    default_text_search_config: 'pg_catalog.english',
    ...(timeZone ? { timezone: timeZone, log_timezone: timeZone } : {}),
    ...values,
  }
  return `# Written by ${product.title} at each start. Changes made here are lost.\n${Object.entries(all).map(([k, v]) => `${k} = '${v.replace(/'/g, "''")}'`).join('\n')}\n`
}

/** Who may sign in to the database: only programs on this computer, and only with the password. */
export const signInRules = () => `# Written by ${product.title} at each start. Changes made here are lost.\nhost all all 127.0.0.1/32 scram-sha-256\nhost all all ::1/128 scram-sha-256\n`

/** A database that was put aside: the folder that holds it now, and whether that was done because it could not be read. */
export interface Aside { folder: string; damaged: boolean }

/** What postmaster.pid says about the database that runs in a folder, or ran there last. */
export interface Mark { pid: number; port: number | null; status: string }
export function markOf(pidFile: string): Mark | null {
  const lines = pidFile.split(/\r?\n/)
  const pid = Number(lines[0]?.trim())
  if (!Number.isInteger(pid) || pid <= 0) return null
  const port = Number(lines[3]?.trim())
  return { pid, port: Number.isInteger(port) && port > 0 && port < 65536 ? port : null, status: (lines[7] ?? '').trim() }
}

/** A running process: the file of its program and the command it was started with. */
export interface Running { file: string; command: string }

const DETAILS = (pid: number) => `$p = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if ($p) { 'file ' + [uri]::EscapeDataString([string]$p.ExecutablePath); 'command ' + [uri]::EscapeDataString([string]$p.CommandLine) } else { 'none' }`
const POWERSHELL = ['-NoProfile', '-NonInteractive', '-Command']
/**
 * Null: no such process. Undefined: there is one, but Windows does not tell which program it is (it does not for a process of
 * another user or of Windows itself). That is "not known", never "a stranger".
 */
export function fromPowerShell(out: string): Running | null | undefined {
  if (/^none\s*$/m.test(out)) return null
  const part = (name: string) => { const found = new RegExp(`^${name} (.*)$`, 'm').exec(out); try { return found ? decodeURIComponent(found[1]!.trim()) : undefined } catch { return undefined } }
  const file = part('file'), command = part('command')
  return !file || !command ? undefined : { file, command }
}

/** The process with this number: null when there is none, undefined when the computer doesn't tell. */
export async function processDetails(pid: number): Promise<Running | null | undefined> {
  try {
    if (process.platform === 'win32') return fromPowerShell((await ask(POWERSHELL_FILE, [...POWERSHELL, DETAILS(pid)], { windowsHide: true, timeout: 30_000 })).stdout)
    const one = async (column: string) => (await ask('ps', ['-ww', '-o', `${column}=`, '-p', String(pid)], { timeout: 15_000 })).stdout.trim()
    const file = await one('comm').catch((error: { code?: unknown }) => (error.code === 1 ? '' : Promise.reject(error)))
    return file ? { file, command: await one('args') } : null
  } catch {
    return undefined
  }
}
/** The same without waiting in between, for the last moments before the computer switches off. */
export function processDetailsNow(pid: number, timeout = 4000): Running | null | undefined {
  try {
    if (process.platform === 'win32') return fromPowerShell(execFileSync(POWERSHELL_FILE, [...POWERSHELL, DETAILS(pid)], { windowsHide: true, timeout, encoding: 'utf8' }))
    const one = (column: string) => execFileSync('ps', ['-ww', '-o', `${column}=`, '-p', String(pid)], { timeout, encoding: 'utf8' }).trim()
    const file = one('comm')
    return file ? { file, command: one('args') } : null
  } catch (error) {
    return process.platform !== 'win32' && (error as { status?: unknown }).status === 1 ? null : undefined
  }
}

const same = (text: string) => text.replaceAll('\\', '/').toLowerCase()
const real = (file: string) => { try { return realpathSync.native(file) } catch { return file } }

/**
 * Is this process the database of this program? Only then may it be told to stop.
 * A number in an old postmaster.pid can belong to any other program by now, also to another PostgreSQL on this computer.
 */
export function isOurs(running: Running | null | undefined, postgresFile: string, folders: string[]): boolean {
  if (!running || !running.file) return false
  if (same(real(running.file)) !== same(real(postgresFile))) return false
  const command = same(running.command)
  return folders.some((folder) => command.includes(same(folder)))
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() => (address && typeof address === 'object' ? resolve(address.port) : reject(new Error('no free port'))))
    })
  })
}

const two = (n: number) => String(n).padStart(2, '0')
const stamp = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code ?? ''

export class Postgres {
  readonly #bin: string
  readonly #share: string
  readonly #places: DataPlaces
  readonly #log: string
  /** The process number of the database this object started, to know it again without asking the computer. */
  #started: number | null = null
  /** Called when a start takes long because the database repairs itself after a crash or a power cut. */
  onRepair: () => void = () => {}

  constructor(bin: string, share: string, places: DataPlaces) {
    this.#bin = bin
    this.#share = share
    this.#places = places
    this.#log = path.join(places.logs, 'database.log')
  }

  get serverLog() { return path.join(this.#places.logs, 'database-server.log') }
  #program(name: string) { return path.join(plainPath(this.#bin), `${name}${exe}`) }
  #run(name: string, args: string[]) { return run(this.#program(name), args, this.#log, environment()).catch((error: unknown) => { throw new Error(brokenPart(this.#program(name), product.title), { cause: error }) }) }
  #needPrograms() { needParts(['initdb', 'pg_ctl', 'postgres'].map((name) => this.#program(name)), product.title) }
  #folder() { return plainPath(this.#places.database) }
  #pidFile() { return path.join(this.#places.database, 'postmaster.pid') }
  #help() { return `Start ${product.title} again. If it happens again, restore your last backup. (For whoever helps: the logs are in ${this.#places.logs}.)` }

  #mark(): Mark | null {
    try { return markOf(readFileSync(this.#pidFile(), 'utf8')) } catch { return null }
  }

  #judge(mark: Mark, running: Running | null | undefined): 'ours' | 'other' | 'unknown' {
    if (running === undefined) return mark.pid === this.#started ? 'ours' : 'unknown'
    return isOurs(running, this.#program('postgres'), [this.#folder(), this.#places.database]) ? 'ours' : 'other'
  }

  /** Is there a database at all? 'damaged': the folder holds files, but not a database that can be opened. */
  #look(): 'none' | 'there' | 'damaged' {
    const unreadable = (error: unknown) => new DatabaseDown(`The database's folder can't be read (${codeOf(error) || 'unknown reason'}): ${this.#places.database}. Another program may be using it. Close other programs or restart the computer, then start ${product.title} again.`)
    let names: string[]
    try { names = readdirSync(this.#places.database) } catch (error) {
      if (codeOf(error) === 'ENOENT') return 'none'
      throw unreadable(error)
    }
    if (names.length === 0) return 'none'
    try { statSync(path.join(this.#places.database, 'PG_VERSION')); return 'there' } catch (error) {
      if (codeOf(error) === 'ENOENT') return 'damaged'
      throw unreadable(error)
    }
  }

  /** Starts the database, makes it first if there is none, and gives its address. */
  async start(): Promise<string> {
    mkdirSync(this.#places.logs, { recursive: true })
    const state = this.#look()
    if (state !== 'there') {
      this.#needPrograms()
      const before = this.aside().at(-1)
      if (state === 'damaged') await this.putAside(true)
      // Putting aside was cut off after the database: what belongs to that one must not stay for the new one.
      else if (before) await this.#takeAlong(before.folder)
      await this.#make()
    }

    let port = 0
    const mark = this.#mark()
    // 'unknown': the computer does not tell what runs under the number. The mark then stays as it is. If it names a stranger,
    // the database's own start finds that out and goes on; if it names this database, still running, the start fails without harm.
    const whose = mark ? this.#judge(mark, await processDetails(mark.pid)) : 'other'
    if (mark && whose === 'ours' && mark.status === 'starting') {
      // It repairs itself after a crash. Stopping it now would only make the repair begin again.
      this.onRepair()
      port = await this.#untilReady()
    } else {
      if (mark && whose === 'ours') await this.stop()
      else if (whose === 'other') rmSync(this.#pidFile(), { force: true })
      this.#needPrograms()
      this.#writeSettings()
      trimLog(this.serverLog)
      if (!existsSync(this.serverLog)) writeFileSync(this.serverLog, '')
      for (let attempt = 1; ; attempt++) {
        port = await freePort()
        const code = await this.#run('pg_ctl', ['start', '-D', this.#folder(), '-l', plainPath(this.serverLog), '-w', '-t', '180', '-o', `-p ${port}`])
        if (code === 0) break
        // Not ready in time, but running: it is repairing itself. Starting another one would not help.
        const now = this.#mark()
        const nowWhose = now ? this.#judge(now, await processDetails(now.pid)) : 'other'
        if (now && nowWhose === 'ours') { this.onRepair(); port = await this.#untilReady(); break }
        if (nowWhose === 'unknown') throw new DatabaseDown(`The database did not start, and the computer doesn't tell whether it still runs from before. Restart the computer, then start ${product.title} again. (For whoever helps: the logs are in ${this.#places.logs}.)`)
        // Another program may have taken the port in the meantime.
        if (attempt === 3) throw new DatabaseDown(!databaseCanOpen(this.#folder()) ? noPlainName(this.#places.database, product.title) : `The database did not start. ${this.#help()}`)
      }
    }
    this.#started = this.#mark()?.pid ?? null
    const password = readFileSync(this.#places.password, 'utf8').trim()
    return `postgres://${USER}:${password}@127.0.0.1:${port}/postgres`
  }

  /**
   * Has the database that was started ended by itself? A quick look without asking the computer for details:
   * its mark is gone, or no process has the mark's number any more.
   */
  gone(): boolean {
    const mark = this.#mark()
    if (!mark) return true
    try { process.kill(mark.pid, 0); return false } catch (error) { return codeOf(error) === 'ESRCH' }
  }

  /** Waits for a database that is starting, however long its repair takes, and gives its port. */
  async #untilReady(): Promise<number> {
    for (let turn = 0; ; turn++) {
      const mark = this.#mark()
      if (mark?.status === 'ready' && mark.port) return mark.port
      if (!mark || (turn % 5 === 4 && this.#judge(mark, await processDetails(mark.pid)) === 'other')) throw new DatabaseDown(`The database did not start. ${this.#help()}`)
      await wait(1000)
    }
  }

  /** Settings and sign-in rules are this program's own, whatever the folder held before. */
  #writeSettings() {
    const folder = this.#places.database
    writeFileSync(path.join(folder, 'postgresql.conf'), databaseSettings(product.database, zoneForDatabase(this.#share)))
    writeFileSync(path.join(folder, 'postgresql.auto.conf'), '# Do not edit this file manually!\n')
    writeFileSync(path.join(folder, 'pg_hba.conf'), signInRules())
    writeFileSync(path.join(folder, 'pg_ident.conf'), '# No other names.\n')
    for (const name of ['suite.conf', 'recovery.signal', 'standby.signal', 'recovery.conf']) rmSync(path.join(folder, name), { force: true })
  }

  /** Makes a new database in a folder beside the real one, so that a power cut in between leaves nothing half made. */
  async #make() {
    const making = `${this.#places.database}-new`
    rmSync(making, { recursive: true, force: true })
    mkdirSync(making, { recursive: true })
    const password = randomBytes(24).toString('hex')
    const passwordFile = `${this.#places.password}-new`
    writeFileSync(passwordFile, password, { mode: 0o600, flush: true })
    const code = await this.#run('initdb', ['-D', plainPath(making), '-U', USER, '-A', 'scram-sha-256', `--pwfile=${plainPath(passwordFile)}`, ...languageOfNewDatabase(), '--no-instructions'])
    if (code !== 0) throw new DatabaseDown(!databaseCanOpen(plainPath(making)) ? noPlainName(this.#places.folder, product.title) : `The database could not be made. Look whether the disk is full, then start ${product.title} again. (For whoever helps: the log is ${this.#log}.)`)
    // An empty folder may be in the way. A folder that holds anything is never deleted here: rmdir refuses it.
    try { rmdirSync(this.#places.database) } catch (error) { if (codeOf(error) !== 'ENOENT') throw new DatabaseDown(`The database's folder is in use: ${this.#places.database}. Restart the computer, then start ${product.title} again.`) }
    // The password goes first: a database without its password would be lost, a password without a database is made again.
    rmSync(this.#places.password, { force: true })
    await rename(passwordFile, this.#places.password)
    // Right after the folder was made, a virus scanner may still look at its files.
    await rename(making, this.#places.database)
  }

  /**
   * Puts a database that can't be used aside, with its password and what belongs to it in the data folder. Nothing is deleted.
   * Gives the folder that holds it now. That folder is written down until the person has been told (see `aside` and `asideTold`),
   * so it is told also when the start after it fails or is cut off.
   */
  async putAside(damaged = false): Promise<string> {
    const aside = path.join(this.#places.folder, `database-damaged-${stamp()}`)
    mkdirSync(aside, { recursive: true })
    try {
      // The password goes first, as a copy: a new database replaces the old password, and the one put aside would be lost without it.
      if (existsSync(this.#places.password)) writeFileSync(path.join(aside, 'database-password'), readFileSync(this.#places.password), { mode: 0o600, flush: true })
      this.#writeAside([...this.aside(), { folder: aside, damaged }])
      await rename(this.#places.database, path.join(aside, 'database'))
      await this.#takeAlong(aside)
    } catch (error) {
      // All of it or nothing. When it can't come back now either, it stays aside, and the message says where.
      if (existsSync(path.join(aside, 'database'))) await this.putBack(aside).catch(() => {})
      else rmSync(aside, { recursive: true, force: true })
      throw error
    }
    return aside
  }

  /** What belongs to the database that was put aside follows it. What is there already stays. */
  async #takeAlong(aside: string): Promise<void> {
    for (const name of product.withDatabase) {
      const from = path.join(this.#places.server, name), to = path.join(aside, 'data', name)
      if (!existsSync(from) || existsSync(to)) continue
      mkdirSync(path.dirname(to), { recursive: true })
      await rename(from, to)
    }
  }

  #writeAside(all: Aside[]) { writeFileSync(this.#places.aside, JSON.stringify(all), { flush: true }) }
  /** The databases that were put aside and that the person has not been told about. */
  aside(): Aside[] {
    try { return (JSON.parse(readFileSync(this.#places.aside, 'utf8')) as Aside[]).filter(({ folder }) => existsSync(path.join(folder, 'database'))) } catch { return [] }
  }
  asideTold(): void { rmSync(this.#places.aside, { force: true }) }

  /** The start with an empty database did not work either, and nothing runs: the database that was put aside comes back, and the empty one goes. */
  async putBack(aside: string): Promise<void> {
    const empty = `${this.#places.database}-new`
    if (existsSync(this.#places.database)) {
      rmSync(empty, { recursive: true, force: true })
      await rename(this.#places.database, empty)
    }
    // The database goes last: cut off before that, the next start finds none and puts the rest aside again.
    for (const name of product.withDatabase) {
      const now = path.join(this.#places.server, name), old = path.join(aside, 'data', name), made = path.join(aside, 'data-new', name)
      // Without an old one, what is there now may be the person's own, which was never moved.
      if (existsSync(now) && existsSync(old)) { mkdirSync(path.dirname(made), { recursive: true }); rmSync(made, { recursive: true, force: true }); await rename(now, made) }
      if (existsSync(old)) await rename(old, now)
    }
    const password = path.join(aside, 'database-password')
    if (existsSync(password)) writeFileSync(this.#places.password, readFileSync(password), { mode: 0o600, flush: true })
    await rename(path.join(aside, 'database'), this.#places.database)
    // What is left holds nothing of the person's, so a file that can't be deleted now does no harm.
    try { rmSync(aside, { recursive: true, force: true }); rmSync(empty, { recursive: true, force: true }) } catch { /* see above */ }
    if (this.aside().length === 0) this.asideTold()
  }

  #stopArguments(seconds: number) { return ['stop', '-D', this.#folder(), '-m', 'fast', '-w', '-t', String(seconds)] }

  /**
   * Stops the database in the clean way and makes sure that it has stopped.
   * Only a process that is this program's own database is told to stop; an old postmaster.pid of a process that is gone is only deleted.
   */
  async stop(): Promise<void> {
    const mark = this.#mark()
    if (!mark) return
    const whose = this.#judge(mark, await processDetails(mark.pid))
    if (whose === 'other') { rmSync(this.#pidFile(), { force: true }); return }
    if (whose === 'unknown') throw new DatabaseDown(`The computer doesn't tell whether the database still runs. Restart the computer, then start ${product.title} again.`)
    const code = await this.#run('pg_ctl', this.#stopArguments(120))
    const left = this.#mark()
    if (!left) return
    // It may have ended in this very moment, leaving its file behind.
    if (this.#judge(left, await processDetails(left.pid)) === 'other') { rmSync(this.#pidFile(), { force: true }); return }
    throw new DatabaseDown(`The database did not stop (${code}). Wait a minute and try again, or restart the computer. (For whoever helps: the logs are in ${this.#places.logs}.)`)
  }

  /** The same in one go, without waiting for anything else: Windows is signing out or switching off and ends every program in a few seconds. */
  stopAtOnce(): void {
    const mark = this.#mark()
    if (!mark) return
    // Asking Windows about the process can take four of the about five seconds that are left, so a database that this copy started is not asked about.
    if (mark.pid !== this.#started && this.#judge(mark, processDetailsNow(mark.pid)) !== 'ours') return
    runNow(this.#program('pg_ctl'), this.#stopArguments(15), this.#log, environment(), 20_000)
  }
}
