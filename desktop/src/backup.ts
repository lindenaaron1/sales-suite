import { spawn } from 'node:child_process'
import { closeSync, cpSync, createWriteStream, existsSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, statfsSync, statSync, writeSync } from 'node:fs'
import path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { crc32 } from 'node:zlib'
import yauzl from 'yauzl'
import type { DataPlaces, programPlaces } from './places.js'
import { openLog } from './run.js'
import { serverEnvironment } from './server.js'

/**
 * Format 2 is written and read by the program's server, and any computer can restore it. Earlier versions of this window program
 * copied the database's own files instead (format 1). Such a file is still opened here, on the same kind of computer.
 */
export const FORMAT = 2, OLD_FORMAT = 1
export interface Manifest { app: string; format: number; version: string; madeAt: string; system?: string }
export const thisSystem = `${process.platform}-${process.arch}`

const PARTS = ['database', 'data'] as const
/**
 * What a restore of the old format never takes from a file:
 * the database's settings and sign-in rules (this program writes them itself at each start, so a file from somebody else can't change them),
 * marks of a running database, logs, and public data that can be loaded again.
 */
const LEFT_OUT = /^(database\/(postmaster\.(pid|opts)|postgresql(\.auto)?\.conf|pg_hba\.conf|pg_ident\.conf|suite\.conf|recovery\.(signal|conf|done)|standby\.signal|backup_label(\.old)?|tablespace_map(\.old)?|log(\/|$))|data\/(downloads|logs)(\/|$))/i
export const leftOut = (name: string) => LEFT_OUT.test(name)

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const IN_USE = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'])
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code ?? ''

/**
 * Renames a file or folder, also over an existing file. A virus scanner or a sync tool may hold it for a moment
 * (Windows then answers "in use"), so it is tried again for some seconds.
 */
export async function rename(from: string, to: string, tries = 12): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try { renameSync(from, to); return } catch (error) {
      if (attempt >= tries || !IN_USE.has(codeOf(error))) throw error
      await pause(250 * attempt)
    }
  }
}

/** Writes what the computer still holds in memory for this file or folder to the disk. */
export function toDisk(target: string): void {
  try {
    const handle = openSync(target, 'r')
    try { fsyncSync(handle) } finally { closeSync(handle) }
  } catch { /* Windows can't do this for a folder; the files inside were written one by one */ }
}

/** A stream into a new file that is on the disk when it ends. */
const fileOnDisk = (file: string) => createWriteStream(file, { mode: 0o600, flush: true })

/** '1.10.0' is newer than '1.9.3'. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(/[.-]/).slice(0, 3).map((n) => Number(n) || 0)) as [number[], number[]]
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

/** Windows keeps the database's files in another form than a Mac. The two kinds of Mac keep them in the same form. */
export const family = (system: string) => (system.startsWith('darwin-') ? 'mac' : system)
/** Why this backup can't be restored here, in plain words, or null. */
export function refusal(manifest: Partial<Manifest> | null, app: string, title: string, version: string): string | null {
  if (!manifest || typeof manifest.app !== 'string' || typeof manifest.version !== 'string') return `This file is not a backup of ${title}.`
  if (manifest.app !== app) return `This is a backup of another program, not of ${title}.`
  if (!(Number(manifest.format) <= FORMAT) || isNewer(manifest.version, version)) return `This backup was made with a newer version (${manifest.version}). Install the newest version of ${title} first.`
  if (Number(manifest.format) > OLD_FORMAT) return null
  if (typeof manifest.system !== 'string' || family(manifest.system) !== family(thisSystem)) {
    const from = typeof manifest.system !== 'string' ? 'another kind of computer' : manifest.system.startsWith('win32') ? 'a Windows computer' : family(manifest.system) === 'mac' ? 'a Mac' : 'another kind of computer'
    return `This backup was made on ${from}, by an earlier version of ${title}. Those can be restored only on the same kind of computer: one from Windows on Windows, one from a Mac on a Mac. Restore it there with this version, then make a new backup: that one can be restored on every computer.`
  }
  return null
}

/** The command of the server that goes on now, so that it can be ended with the program. */
let going: ReturnType<typeof spawn> | null = null
export function endCommand(): void { going?.kill('SIGKILL') }

const sentence = (command: Command) => (command === 'backup' ? 'The backup could not be made.' : 'The backup could not be restored.')
type Command = 'backup' | 'restore'
/**
 * Has the program's server make or restore a backup, as a program of its own that ends when it is done. What it says goes into a log.
 * When it did not work, the error is the sentence the server ends with.
 */
export async function backupCommand(command: Command, file: string, { program, server, databaseUrl, logs }: { program: Pick<ReturnType<typeof programPlaces>, 'node' | 'server'>; server: string; databaseUrl: string; logs: string }): Promise<void> {
  mkdirSync(server, { recursive: true, mode: 0o700 })
  const log = path.join(logs, 'backup.log'), out = openLog(log)
  try {
    writeSync(out, `${JSON.stringify({ at: new Date().toISOString(), command, file })}\n`)
    const env = serverEnvironment(process.env, { DATABASE_URL: databaseUrl, DATA_FOLDER: server })
    const child = spawn(program.node, ['--use-system-ca', program.server, command, file, ...(command === 'backup' ? ['--replace'] : [])], { cwd: server, env, stdio: ['ignore', out, 'pipe'], windowsHide: true })
    going = child
    let said = ''
    child.stderr!.setEncoding('utf8').on('data', (text: string) => { writeSync(out, text); said = (said + text).slice(-20_000) })
    const code = await new Promise<number | null>((resolve, reject) => { child.once('error', reject); child.once('close', resolve) }).finally(() => { going = null })
    if (code === 0) return
    // The sentence is for the person. What follows it for whoever helps is in the log.
    const [words = ''] = (said.trim().split(/\r?\n/).at(-1) ?? '').split(' For whoever helps:')
    const known = /^[A-Z"].*[.!]$/.test(words) && !words.startsWith('Error')
    throw new Error(`${known ? words.replace(/ Your data is as it was before\.$/, '') : sentence(command)}${known && !/error inside the program/.test(words) ? '' : ` (For whoever helps: the log is ${log}.)`}`)
  } finally {
    closeSync(out)
  }
}

type Visit = (zip: yauzl.ZipFile, entry: yauzl.Entry) => Promise<boolean>
function eachEntry(file: string, visit: Visit): Promise<void> {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error)
      zip.once('error', reject)
      zip.once('end', resolve)
      zip.on('entry', (entry: yauzl.Entry) => {
        visit(zip, entry).then((goOn) => { if (goOn) zip.readEntry(); else { zip.close(); resolve() } }, (why: unknown) => { zip.close(); reject(why instanceof Error ? why : new Error(String(why))) })
      })
      zip.readEntry()
    })
  })
}
const open = (zip: yauzl.ZipFile, entry: yauzl.Entry) =>
  new Promise<NodeJS.ReadableStream>((resolve, reject) => { zip.openReadStream(entry, (error, stream) => (error ? reject(error) : resolve(stream))) })

/** What a backup says about itself stands at the beginning of its list. The list names every file and can be very long; only the server reads all of it. */
const BEGINNING = 65_536
/** The plain values before the first list or group. */
function firstValues(text: string): Partial<Manifest> {
  const inner = text.slice(1).search(/[[{]/)
  return JSON.parse(inner < 0 ? text : `${text.slice(0, inner + 1).replace(/,[^,]*$/, '')}}`) as Partial<Manifest>
}

export async function readManifest(file: string): Promise<Partial<Manifest> | null> {
  let manifest: Partial<Manifest> | null = null
  try {
    await eachEntry(file, async (zip, entry) => {
      if (entry.fileName !== 'backup.json') return true
      const parts: Buffer[] = []
      let length = 0
      for await (const part of await open(zip, entry)) {
        parts.push(part as Buffer)
        length += part.length
        if (length >= BEGINNING) break
      }
      manifest = firstValues(Buffer.concat(parts).toString('utf8', 0, BEGINNING))
      return false
    })
  } catch {
    return null
  }
  return manifest
}

/** Only the two data folders, the password and the note about the backup are taken, and never a settings file. */
const isTaken = (name: string) => /^(database|data)(\/|$)|^(database-password|backup\.json)$/.test(name) && !leftOut(name)

const roomFor = (folder: string) => { const { bavail, bsize } = statfsSync(folder); return bavail * bsize }
/** Every file takes a little more room than what it holds, and the database needs some to start. */
const PER_FILE = 4_096, AIR = 100_000_000
/** No database packs this well: a file that says so was made to fill the disk. */
const LARGE = 10_000_000_000, MOST_PACKED = 100
const gigabytes = (bytes: number) => `${(bytes / 1e9).toLocaleString('en-US', { maximumFractionDigits: 1 })} GB`
/** Before anything is unpacked. That a file is not longer than its entry says is checked while it is read. */
async function checkRoom(file: string, free: number): Promise<void> {
  let size = 0
  await eachEntry(file, async (_zip, entry) => {
    if (isTaken(entry.fileName.replace(/\/+$/, ''))) size += entry.uncompressedSize + PER_FILE
    return true
  })
  if (size > LARGE && size > MOST_PACKED * statSync(file).size) throw new Error('This file unpacks to far more than any backup holds. Use another backup.')
  if (size + AIR > free) throw new Error(`The disk has too little room: ${gigabytes(size + AIR)} are needed beside your data of now, and ${gigabytes(free)} are free.`)
}

/** Unpacks a backup of the old format into an empty folder and checks each file, so that a damaged one is found before anything is replaced. */
export async function unpack(file: string, into: string, room = roomFor): Promise<void> {
  rmSync(into, { recursive: true, force: true })
  mkdirSync(into, { recursive: true })
  await checkRoom(file, room(into))
  const root = path.resolve(into) + path.sep
  await eachEntry(file, async (zip, entry) => {
    const name = entry.fileName.replace(/\/+$/, '')
    const target = path.resolve(into, entry.fileName)
    if (!(target + path.sep).startsWith(root)) throw new Error('The backup holds a file with a wrong name.')
    if (!isTaken(name)) return true
    if (entry.fileName.endsWith('/')) { mkdirSync(target, { recursive: true, mode: 0o700 }); return true }
    mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
    let sum = 0
    const check = new Transform({ transform(part: Buffer, _encoding, done) { sum = crc32(part, sum); done(null, part) } })
    await pipeline(await open(zip, entry), check, fileOnDisk(target))
    if (sum !== entry.crc32) throw new Error('The backup file is damaged.')
    return true
  })
  if (!existsSync(path.join(into, 'database', 'PG_VERSION')) || !existsSync(path.join(into, 'database-password'))) throw new Error('The backup is not complete.')
}

const NAMES = [...PARTS, 'database-password']
const oldFolder = (places: DataPlaces) => path.join(places.folder, 'before-restore')
/** Old data on its way out. Whatever lies here is no longer needed and is deleted at the next chance. */
const goingFolder = (places: DataPlaces) => path.join(places.folder, 'before-restore-delete')
/** Where a restore makes the new data, beside the present data. */
export const unpackFolder = (places: DataPlaces) => path.join(places.folder, 'restoring')
const isFolder = (folder: string) => { try { return statSync(folder).isDirectory() } catch { return false } }

/** What belongs to this computer and not to the data: the folder and the hour of the daily backup, and its place in an office. */
const OF_THIS_COMPUTER = ['daily-backup.json', 'office-here.json', 'office']
/** The new data gets them from the present data, unless the backup brings them itself. */
export function keepOwnSettings(places: DataPlaces, unpacked: string): void {
  for (const name of OF_THIS_COMPUTER) {
    const from = path.join(places.server, name), to = path.join(unpacked, 'data', name)
    if (existsSync(from) && !existsSync(to)) cpSync(from, to, { recursive: true })
  }
}

/** Puts the unpacked data in the place of the present data, which is kept beside it until `keepNew` or `backToOld`. */
export async function putInPlace(places: DataPlaces, unpacked: string): Promise<void> {
  const old = oldFolder(places)
  rmSync(old, { recursive: true, force: true })
  mkdirSync(old, { recursive: true })
  for (const name of NAMES) if (existsSync(path.join(places.folder, name))) await rename(path.join(places.folder, name), path.join(old, name))
  for (const name of NAMES) if (existsSync(path.join(unpacked, name))) await rename(path.join(unpacked, name), path.join(places.folder, name))
  rmSync(unpacked, { recursive: true, force: true })
  toDisk(places.folder)
}

/**
 * The restored data works: the old data goes. It first gets another name in one step, and only then it is deleted
 * file by file. A power cut in the middle of deleting therefore never leaves a half-deleted folder that the next
 * start could take for old data to bring back. What can't be deleted now (another program may hold a file) goes at the next start.
 */
export async function keepNew(places: DataPlaces, remove: (folder: string) => void = (folder) => rmSync(folder, { recursive: true, force: true })): Promise<void> {
  const old = oldFolder(places), going = goingFolder(places)
  if (isFolder(old)) {
    // Into a folder of its own, so that something left from an earlier time is never in the way.
    mkdirSync(going, { recursive: true })
    await rename(old, path.join(going, String(Date.now())))
    toDisk(places.folder)
  }
  try { remove(going) } catch { /* the next start deletes it */ }
}

/** Brings the old data back, also at the next start after a power cut in the middle of a restore. */
export async function backToOld(places: DataPlaces): Promise<boolean> {
  const old = oldFolder(places)
  if (!isFolder(old)) return false
  for (const name of NAMES) {
    if (!existsSync(path.join(old, name))) continue
    rmSync(path.join(places.folder, name), { recursive: true, force: true })
    await rename(path.join(old, name), path.join(places.folder, name))
  }
  rmSync(old, { recursive: true, force: true })
  toDisk(places.folder)
  return true
}

/**
 * At each start: a restore that was cut off in the middle gives the old data back,
 * and what a finished or a cut-off restore left lying around is deleted. Gives true when old data came back.
 */
export async function tidyAfterRestore(places: DataPlaces): Promise<boolean> {
  const back = await backToOld(places)
  // Something that is still in use there does not hold the start up. It goes at the next one.
  for (const folder of [goingFolder(places), unpackFolder(places)]) try { rmSync(folder, { recursive: true, force: true }) } catch { /* next time */ }
  return back
}
