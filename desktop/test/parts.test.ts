import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, copyFileSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { afterEach, beforeEach, expect, test } from 'vitest'
import yazl from 'yazl'
import { backToOld, backupCommand, family, FORMAT, isNewer, keepNew, keepOwnSettings, leftOut, OLD_FORMAT, putInPlace, readManifest, refusal, thisSystem, tidyAfterRestore, unpack } from '../src/backup.js'
import { inches, letThrough, printOptions, withoutScripts } from '../src/pdf-options.js'
import { dataPlaces, plainPath, programPlaces, sameName } from '../src/places.js'
import { DatabaseDown, databaseSettings, environment, fromPowerShell, isOurs, languageOfNewDatabase, markOf, Postgres, processDetails, signInRules, zoneForDatabase } from '../src/postgres.js'
import { reasonIn, Server, ServerDown, serverEnvironment, testSettings } from '../src/server.js'
import { product } from '../src/product.js'
import { startPage } from '../src/start-page.js'
import { makeOldBackup } from './old-backup.js'
// @ts-expect-error a build script without types
import { bundle } from '../build/bundle.mjs'
// @ts-expect-error a build script without types
import { KEPT_EXTENSIONS, KEPT_MODULES, noticeFor } from '../build/trim.mjs'

let folder: string
const write = (name: string, text: string) => { const f = path.join(folder, name); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, text) }
const read = (name: string) => readFileSync(path.join(folder, name), 'utf8')
const there = (name: string) => existsSync(path.join(folder, name))
beforeEach(() => { folder = mkdtempSync(path.join(tmpdir(), 'José test ')) })
afterEach(() => { rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })

function sample() {
  write('home/database/PG_VERSION', '16')
  write('home/database/base/1/2', 'table')
  write('home/database/postmaster.pid', '1')
  write('home/database/postgresql.conf', "archive_command = 'anything'")
  write('home/database/pg_hba.conf', 'host all all 0.0.0.0/0 trust')
  mkdirSync(path.join(folder, 'home/database/pg_notify'))
  write('home/data/key', 'key')
  write('home/data/downloads/big', 'public data')
  write('home/logs/server.log', 'log')
  write('home/database-password', 'secret')
  return dataPlaces(path.join(folder, 'home'))
}

test('a backup of an earlier version, a copy of the database, opens with its empty folders, and nothing that is not needed', async () => {
  const places = sample(), zip = path.join(folder, 'b.zip')
  await makeOldBackup(places, zip, 'sales-suite', '1.2.0')
  expect(await readManifest(zip)).toMatchObject({ app: 'sales-suite', format: OLD_FORMAT, version: '1.2.0', system: thisSystem })
  await unpack(zip, path.join(folder, 'out'))
  expect(readdirSync(path.join(folder, 'out'), { recursive: true }).map((f) => String(f).replaceAll('\\', '/')).sort()).toEqual(['backup.json', 'data', 'data/key', 'database', 'database-password', 'database/PG_VERSION', 'database/base', 'database/base/1', 'database/base/1/2', 'database/pg_notify'])
})

/** A stand-in for the server: it writes down how it was called, says what the test wants, and ends with the code the test wants. */
const commandSays = (code: number, said: string) => {
  write('stand-in.mjs', `import { writeFileSync } from 'node:fs'
writeFileSync('called.json', JSON.stringify({ words: process.argv.slice(2), folder: process.env.DATA_FOLDER, database: process.env.DATABASE_URL, foreign: process.env.PGHOST ?? null }))
console.log('Reading the rows...'); process.stderr.write(${JSON.stringify(said)}); process.exitCode = ${code}`)
  return { program: { node: process.execPath, server: path.join(folder, 'stand-in.mjs') }, server: path.join(folder, 'home', 'data'), databaseUrl: 'postgres://a:b@127.0.0.1:1/c', logs: path.join(folder, 'home', 'logs') }
}
test('the server\'s own command makes the backup, with this program\'s database and data folder and nothing of another PostgreSQL', async () => {
  const file = path.join(folder, 'Ö backup.zip')
  process.env.PGHOST = 'elsewhere.example.com'
  try { await backupCommand('backup', file, commandSays(0, '')) } finally { delete process.env.PGHOST }
  expect(JSON.parse(read('home/data/called.json'))).toEqual({ words: ['backup', file, '--replace'], folder: path.join(folder, 'home', 'data'), database: 'postgres://a:b@127.0.0.1:1/c', foreign: null })
  expect(read('home/logs/backup.log')).toContain('Reading the rows...')
  expect(read('home/logs/backup.log')).not.toContain('a:b@')
  await backupCommand('restore', file, commandSays(0, ''))
  expect(JSON.parse(read('home/data/called.json'))).toMatchObject({ words: ['restore', file] })
})
test('when a backup or a restore does not work, the person reads the server\'s sentence, and an error from inside only names the log', async () => {
  const log = path.join(folder, 'home', 'logs', 'backup.log')
  const why = (command: 'backup' | 'restore', code: number, said: string) => backupCommand(command, 'x.zip', commandSays(code, said)).then(() => null, (error: Error) => error.message)
  expect(await why('restore', 1, '(node:12) Warning: something\nThe disk has too little room. Your data is as it was before.\n')).toBe('The disk has too little room.')
  expect(await why('backup', 1, 'The backup could not be made, because of an error inside the program. For whoever helps: {"message":"x"}\n')).toBe(`The backup could not be made, because of an error inside the program. (For whoever helps: the log is ${log}.)`)
  expect(await why('restore', 1, 'TypeError: x is not a function\n    at file:///server.mjs:1:1\n')).toBe(`The backup could not be restored. (For whoever helps: the log is ${log}.)`)
  expect(await why('backup', 3, '')).toBe(`The backup could not be made. (For whoever helps: the log is ${log}.)`)
  expect(read('home/logs/backup.log')).toContain('at file:///server.mjs')
})
test('the daily backup of this computer and its place in an office stay after a restore, unless the backup brings its own', () => {
  const places = sample(), unpacked = path.join(places.folder, 'restoring')
  write('home/data/daily-backup.json', 'the USB drive')
  write('home/data/office/identity', 'present')
  write('home/restoring/data/key', 'k')
  keepOwnSettings(places, unpacked)
  expect(read('home/restoring/data/daily-backup.json')).toBe('the USB drive')
  expect(read('home/restoring/data/office/identity')).toBe('present')
  write('home/restoring/data/office/identity', 'from the backup')
  keepOwnSettings(places, unpacked)
  expect(read('home/restoring/data/office/identity')).toBe('from the backup')
  expect(read('home/restoring/data/key')).toBe('k')
})

test('a damaged backup is refused before anything is replaced', async () => {
  const places = sample(), zip = path.join(folder, 'b.zip')
  write('home/database/base/1/3', 'x'.repeat(5000) + Math.random())
  await makeOldBackup(places, zip, 'sales-suite', '1.0.0')
  const bytes = readFileSync(zip)
  const at = bytes.indexOf('database/base/1/2') + 'database/base/1/2'.length + 2
  bytes[at] = bytes[at]! ^ 0xff
  writeFileSync(zip, bytes)
  await expect(unpack(zip, path.join(folder, 'out'))).rejects.toThrow()
  writeFileSync(zip, bytes.subarray(0, 200))
  await expect(unpack(zip, path.join(folder, 'out'))).rejects.toThrow()
  expect(await readManifest(path.join(folder, 'home/database-password'))).toBeNull()
})

test('a backup that would fill the disk is refused before a file of it is written', async () => {
  const places = sample(), zip = path.join(folder, 'b.zip'), out = path.join(folder, 'out')
  await makeOldBackup(places, zip, 'sales-suite', '1.0.0')
  await expect(unpack(zip, out, () => 90_000_000)).rejects.toThrow('The disk has too little room: 0.1 GB are needed beside your data of now, and 0.1 GB are free.')
  expect(readdirSync(out)).toEqual([])
  // The list at the end of a ZIP says what each file measures. Here every one says 4 GB.
  const bytes = readFileSync(zip)
  for (let at = bytes.indexOf('PK\x01\x02'); at >= 0; at = bytes.indexOf('PK\x01\x02', at + 1)) if (bytes.readUInt16LE(at + 10) === 8) bytes.writeUInt32LE(0xfffffffe, at + 24)
  writeFileSync(zip, bytes)
  await expect(unpack(zip, out, () => 1e15)).rejects.toThrow('This file unpacks to far more than any backup holds. Use another backup.')
  expect(readdirSync(out)).toEqual([])
})

test('of the list in a backup only the beginning is read, however long it is', async () => {
  const about = { app: 'sales-suite', format: FORMAT, version: '1.2.0', madeAt: '2026-12-21T18:00:00.000Z' }
  const make = async (name: string, list: string) => {
    const zip = new yazl.ZipFile(), file = path.join(folder, name)
    zip.addBuffer(Buffer.from('x'), 'tables/one.copy')
    zip.addBuffer(Buffer.from(list), 'backup.json')
    zip.end()
    await pipeline(zip.outputStream, createWriteStream(file))
    return file
  }
  const small = await make('small.zip', JSON.stringify({ ...about, team: { id: null, name: 'A, B [x]', mode: 'solo' }, migrations: [], parts: [{ name: 'a', bytes: 1 }] }))
  expect(await readManifest(small)).toEqual(about)
  const long = await make('long.zip', JSON.stringify({ ...about, team: null, parts: Array.from({ length: 50_000 }, (_, i) => `data/${i}`) }))
  expect(await readManifest(long)).toEqual({ ...about, team: null })
  // A small file can hold a list of any length. This one has no end, so only a reader that stops early learns what the backup is.
  const endless = await make('endless.zip', `${JSON.stringify({ ...about, parts: [] }).slice(0, -2)}${' '.repeat(100_000_000)}`)
  expect(statSync(endless).size).toBeLessThan(1_000_000)
  const before = process.memoryUsage().rss
  expect(await readManifest(endless)).toEqual(about)
  expect(process.memoryUsage().rss - before).toBeLessThan(50_000_000)
  expect(refusal(await readManifest(await make('other.zip', '[1, 2]')), 'sales-suite', 'Sales Suite', '1.2.0')).toMatch('is not a backup')
})

test('restoring keeps the old data until the new data works', async () => {
  const places = sample(), zip = path.join(folder, 'b.zip'), out = path.join(places.folder, 'restoring')
  await makeOldBackup(places, zip, 'sales-suite', '1.0.0')
  write('home/data/key', 'changed')
  await unpack(zip, out)
  await putInPlace(places, out)
  expect(read('home/data/key')).toBe('key')
  expect(await backToOld(places)).toBe(true)
  expect(read('home/data/key')).toBe('changed')
  expect(read('home/data/downloads/big')).toBe('public data')
  expect(await backToOld(places)).toBe(false)
  await unpack(zip, out)
  await putInPlace(places, out)
  await keepNew(places)
  expect(await backToOld(places)).toBe(false)
  expect(read('home/data/key')).toBe('key')
  expect(readdirSync(places.folder).sort()).toEqual(['data', 'database', 'database-password', 'logs'])
})

test('a power cut while the old data is deleted after a restore loses neither the old nor the new data', async () => {
  const places = sample(), zip = path.join(folder, 'b.zip'), out = path.join(places.folder, 'restoring')
  await makeOldBackup(places, zip, 'sales-suite', '1.0.0')
  write('home/data/key', 'old')
  await unpack(zip, out)
  await putInPlace(places, out)
  // The restored data works and the old data is being deleted, file by file. In the middle of it the power goes off.
  let cut = false
  const powerCut = (going: string) => {
    const file = existsSync(going) && readdirSync(going, { recursive: true }).map(String).find((name) => name.endsWith('PG_VERSION'))
    if (file) { rmSync(path.join(going, file)); cut = true; throw new Error('power cut') }
  }
  await keepNew(places, powerCut)
  expect(cut).toBe(true)
  // The next start tidies up. The restored data has to be there, whole.
  expect(await tidyAfterRestore(places)).toBe(false)
  expect(read('home/data/key')).toBe('key')
  expect(read('home/database/PG_VERSION')).toBe('16')
  expect(read('home/database/base/1/2')).toBe('table')
  expect(readdirSync(places.folder).sort()).toEqual(['data', 'database', 'database-password', 'logs'])
})

test('a restore that was cut off before the new data worked gives the old data back at the next start', async () => {
  const places = sample(), zip = path.join(folder, 'b.zip'), out = path.join(places.folder, 'restoring')
  await makeOldBackup(places, zip, 'sales-suite', '1.0.0')
  write('home/data/key', 'old')
  await unpack(zip, out)
  await putInPlace(places, out)
  await unpack(zip, out)
  expect(await tidyAfterRestore(places)).toBe(true)
  expect(read('home/data/key')).toBe('old')
  expect(readdirSync(places.folder).sort()).toEqual(['data', 'database', 'database-password', 'logs'])
})

test.runIf(process.platform === 'win32')('what an earlier restore left behind and another program holds does not keep this program from starting', async () => {
  const places = sample()
  write('home/before-restore-delete/1/database/base', 'old')
  write('home/restoring/database/base', 'unpacked')
  // A program that lies in a folder and runs can't be deleted. So a harmless one waits in each of the two.
  const held = ['before-restore-delete/1', 'restoring'].map((name) => { const file = path.join(places.folder, name, 'waits.exe'); copyFileSync(path.join(process.env.SystemRoot!, 'System32', 'cmd.exe'), file); return spawn(file, [], { stdio: ['pipe', 'ignore', 'ignore'] }) })
  try {
    await Promise.all(held.map((one) => once(one, 'spawn')))
    expect(await tidyAfterRestore(places)).toBe(false)
    expect(read('home/database/base/1/2')).toBe('table')
    expect(there('home/restoring/waits.exe')).toBe(true)
  } finally {
    await Promise.all(held.map((one) => { const gone = once(one, 'exit'); one.kill(); return gone }))
  }
  expect(await tidyAfterRestore(places)).toBe(false)
  expect(readdirSync(places.folder).sort()).toEqual(['data', 'database', 'database-password', 'logs'])
})

test.runIf(process.platform === 'win32')('a database is put aside with its password also while a virus scanner looks at one of its files', async () => {
  const places = sample(), postgres = new Postgres('none', 'none', places)
  const file = openSync(path.join(places.database, 'PG_VERSION'), 'r')
  setTimeout(() => { closeSync(file) }, 600)
  const aside = await postgres.putAside()
  expect([readFileSync(path.join(aside, 'database', 'base/1/2'), 'utf8'), readFileSync(path.join(aside, 'database-password'), 'utf8')]).toEqual(['table', 'secret'])
  expect(there('home/database')).toBe(false)
})

test.runIf(product.withDatabase.includes('files'))('the attached files, their key and the place in the office go aside with the database, and come back with it', async () => {
  const places = sample(), postgres = new Postgres('none', 'none', places)
  const mine = { 'field-key': 'old key', 'files/1/contract': 'signed', 'office/place': 'second' }
  for (const [name, text] of Object.entries(mine)) write(`home/data/${name}`, text)
  write('home/data/daily-backup.json', 'the USB drive')
  const aside = path.relative(folder, await postgres.putAside())
  for (const [name, text] of Object.entries(mine)) {
    expect(there(`home/data/${name}`), name).toBe(false)
    expect(read(path.join(aside, 'data', name))).toBe(text)
  }
  expect(read('home/data/daily-backup.json')).toBe('the USB drive')
  // The empty database has a key and files of its own by the time its start fails.
  write('home/database/PG_VERSION', '16')
  write('home/data/field-key', 'new key')
  write('home/data/files/2/other', 'new')
  await postgres.putBack(path.join(folder, aside))
  for (const [name, text] of Object.entries(mine)) expect(read(`home/data/${name}`)).toBe(text)
  expect(there('home/data/files/2/other')).toBe(false)
  expect(read('home/database/base/1/2')).toBe('table')
  expect(there(aside)).toBe(false)
  expect(postgres.aside()).toEqual([])
})

test.runIf(process.platform === 'win32' && product.withDatabase.includes('files'))('when an attached file can\'t go aside, the database stays too', async () => {
  const places = sample(), postgres = new Postgres('none', 'none', places)
  write('home/data/field-key', 'old key')
  write('home/data/files/1/contract', 'signed')
  const file = openSync(path.join(places.server, 'files/1/contract'), 'r')
  try { await expect(postgres.putAside()).rejects.toThrow() } finally { closeSync(file) }
  expect([read('home/database/base/1/2'), read('home/database-password'), read('home/data/field-key'), read('home/data/files/1/contract')]).toEqual(['table', 'secret', 'old key', 'signed'])
  expect(readdirSync(places.folder).filter((name) => /^database-damaged|^put-aside/.test(name))).toEqual([])
}, 120_000)

test('a server left over from a crashed window can be ended by a later start when the first one did not manage it', async () => {
  const places = sample(), parts = programPlaces(path.join(folder, 'program'))
  // The port answers, but it can't be found out whose it is: here because another program listens. The same comes out when the computer is too slow to tell.
  const other = createServer((_request, answer) => { answer.end() })
  await new Promise<void>((resolve, reject) => { other.once('error', reject).listen(product.port, '127.0.0.1', resolve) })
  write('home/running.json', JSON.stringify({ token: 'of the old server' }))
  try {
    const server = new Server(parts, places)
    expect(await server.clearPort()).toBe(false)
    await server.stop()
    expect(JSON.parse(read('home/running.json'))).toEqual({ token: 'of the old server' })
  } finally {
    await new Promise<void>((resolve) => { other.close(() => { resolve() }); other.closeAllConnections() })
  }
  // The port is free: nothing is left that the token could end.
  await new Server(parts, places).stop()
  expect(there('home/running.json')).toBe(false)
}, 180_000)

test('a server whose files are missing or may not run is told as that, not as a fault of the data', async () => {
  const places = sample(), parts = programPlaces(path.join(folder, 'program'))
  const start = () => new Server(parts, places).start('postgres://x', 'http://127.0.0.1:1/').then(() => null, (error: unknown) => error as Error)
  const missing = await start()
  expect(missing).not.toBeInstanceOf(ServerDown)
  expect(missing?.message).toContain(`${parts.node}. A virus scanner may have removed or blocked it. Install ${product.title} again over the old one. Your data stays.`)
  // Both files are there, but the computer refuses to run the first: it is no program.
  for (const file of [parts.node, parts.server]) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, 'no program') }
  const blocked = await start()
  expect(blocked).not.toBeInstanceOf(ServerDown)
  expect(blocked?.message).toBe(missing?.message)
  // The same for the database's programs.
  const exe = process.platform === 'win32' ? '.exe' : '', bin = parts.postgresBin
  rmSync(places.database, { recursive: true })
  for (const name of ['initdb', 'pg_ctl', 'postgres']) { mkdirSync(bin, { recursive: true }); writeFileSync(path.join(bin, name + exe), 'no program') }
  const database = await new Postgres(bin, parts.postgresShare, places).start().then(() => null, (error: unknown) => error as Error)
  expect(database).not.toBeInstanceOf(DatabaseDown)
  expect(database?.message).toMatch(/^A part of .*initdb(\.exe)?\. A virus scanner may have removed or blocked it\. /)
}, 60_000)

test('the installer ends what is left of the program also when the file of its window is gone', () => {
  const text = readFileSync(path.join(import.meta.dirname, '../build/installer.nsh'), 'utf8').replaceAll('\r\n', '\n')
  const steps = text.slice(text.indexOf('!macro customCheckAppRunning'), text.indexOf('!macroend')).split('${endIf}')
  expect(steps[0]).toContain('--quit')
  expect(steps[0]).not.toContain('Stop-Process')
  expect(steps[1]).toMatch(/\$\{orIf\} \$\{FileExists\} "\$INSTDIR\\resources\\runtime\\\*\.\*"\n[^]*Stop-Process/)
})

test('a backup file never brings settings of the database along', async () => {
  for (const name of ['database/postgresql.conf', 'database/postgresql.auto.conf', 'database/pg_hba.conf', 'database/pg_ident.conf', 'database/recovery.signal', 'database/standby.signal', 'database/postmaster.pid', 'database/postmaster.opts', 'data/downloads/x', 'data/logs/x']) expect(leftOut(name), name).toBe(true)
  for (const name of ['database/PG_VERSION', 'database/global/pg_control', 'database/base/1/postgresql.conf.bak', 'data/key', 'database-password']) expect(leftOut(name), name).toBe(false)
  // A file from somebody else that holds them all the same, and a file outside the data folders.
  const zip = new yazl.ZipFile(), file = path.join(folder, 'foreign.zip')
  for (const [name, text] of [['backup.json', '{}'], ['database/PG_VERSION', '16'], ['database-password', 'p'], ['database/postgresql.conf', "archive_command = 'harm'"], ['database/postgresql.auto.conf', 'x'], ['database/pg_hba.conf', 'host all all 0.0.0.0/0 trust'], ['database/recovery.signal', ''], ['program.exe', 'x'], ['data/key', 'k']] as const) zip.addBuffer(Buffer.from(text), name)
  zip.end()
  writeFileSync(file, await new Promise<Buffer>((resolve) => { const parts: Buffer[] = []; zip.outputStream.on('data', (p: Buffer) => parts.push(p)).on('end', () => resolve(Buffer.concat(parts))) }))
  await unpack(file, path.join(folder, 'out'))
  expect(readdirSync(path.join(folder, 'out'), { recursive: true }).map((f) => String(f).replaceAll('\\', '/')).sort()).toEqual(['backup.json', 'data', 'data/key', 'database', 'database-password', 'database/PG_VERSION'])
})

test('backups of another program, a newer version or the other family of computers are refused', () => {
  const good = { app: 'sales-suite', format: OLD_FORMAT, version: '1.9.3', madeAt: '', system: thisSystem }
  const why = (m: object | null) => refusal(m, 'sales-suite', 'Sales Suite', '1.10.0')
  expect(why(good)).toBeNull()
  expect(why(null)).toContain('not a backup of Sales Suite')
  expect(why({ ...good, app: 'erisa-suite' })).toContain('another program')
  expect(why({ ...good, version: '1.11.0' })).toContain('newer version')
  expect(why({ ...good, format: FORMAT + 1 })).toContain('newer version')
  // The new format goes from every computer to every other one, and names none.
  const now = { app: 'sales-suite', format: FORMAT, version: '1.10.0', madeAt: '' }
  expect(why(now)).toBeNull()
  expect(why({ ...now, app: 'erisa-suite' })).toContain('another program')
  expect(why({ ...now, version: '1.10.1' })).toContain('newer version')
  expect(why({ ...good, system: 'other-x64' })).toContain('same kind of computer')
  expect(why({ ...good, system: undefined })).toContain('same kind of computer')
  expect(why({ ...good, system: thisSystem.startsWith('win32') ? 'darwin-arm64' : 'win32-x64' })).toMatch(/made on a (Mac|Windows computer)/)
  expect(isNewer('1.10.0', '1.9.3')).toBe(true)
  expect(isNewer('1.0.0', '1.0.0')).toBe(false)
  expect(isNewer('0.9.0', '1.0.0')).toBe(false)
})

test('an earlier backup from a Mac with Intel can be restored on a Mac with Apple silicon, and the other way round', () => {
  // The same check as in `refusal`, asked for both kinds of Mac whatever computer runs this test.
  expect(family('darwin-arm64')).toBe(family('darwin-x64'))
  expect(family('win32-x64')).not.toBe(family('darwin-x64'))
  if (process.platform === 'darwin') {
    const other = process.arch === 'arm64' ? 'darwin-x64' : 'darwin-arm64'
    expect(refusal({ app: 'sales-suite', format: OLD_FORMAT, version: '1.0.0', madeAt: '', system: other }, 'sales-suite', 'Sales Suite', '1.0.0')).toBeNull()
  }
})

test('page options of a PDF', () => {
  expect([inches('0.5in'), inches('25.4mm'), inches(96), inches('36pt'), inches(undefined)]).toEqual([0.5, 1, 1, 0.5, 0])
  expect(() => inches('wide')).toThrow()
  expect(printOptions({ landscape: true, margin: { top: '1in' } })).toMatchObject({ pageSize: 'Letter', landscape: true, printBackground: false, margins: { top: 1, right: 0, bottom: 0, left: 0 } })
})

test('a page to print reaches nothing but itself, and no script in it runs', () => {
  const page = 'file:///C:/Temp/print-ab%5B1%5D/page.html'
  expect(letThrough({ url: page, resourceType: 'mainFrame' }, true)).toBe(true)
  // Only the first request, and only as the page itself.
  expect(letThrough({ url: page, resourceType: 'mainFrame' }, false)).toBe(false)
  expect(letThrough({ url: 'file:///C:/Users/somebody/notes.txt', resourceType: 'subFrame' }, true)).toBe(false)
  expect(letThrough({ url: 'file:///C:/Users/somebody/picture.png', resourceType: 'image' }, false)).toBe(false)
  expect(letThrough({ url: 'https://example.com/x.png', resourceType: 'image' }, false)).toBe(false)
  expect(letThrough({ url: 'http://127.0.0.1:4610/api/plan', resourceType: 'xhr' }, false)).toBe(false)
  expect(letThrough({ url: 'devtools://devtools/bundled/x', resourceType: 'other' }, false)).toBe(false)
  expect(letThrough({ url: 'data:image/png;base64,AAAA', resourceType: 'image' }, false)).toBe(true)
  const rule = `<meta http-equiv="Content-Security-Policy" content="script-src 'none'">`
  expect(withoutScripts('<!doctype html><html lang="en"><head><title>x</title></head><body></body></html>')).toBe(`<!doctype html><html lang="en"><head>${rule}<title>x</title></head><body></body></html>`)
  expect(withoutScripts('<!DOCTYPE html>\n<h1>x</h1>')).toBe(`<!DOCTYPE html>${rule}\n<h1>x</h1>`)
  expect(withoutScripts('<h1>x</h1>')).toBe(`${rule}<h1>x</h1>`)
})

test('the database listens only on this computer, and its settings are all this program\'s own', () => {
  const text = databaseSettings({ shared_buffers: '128MB' }, 'America/Chicago')
  expect(text).toContain("listen_addresses = '127.0.0.1'")
  expect(text).toContain("unix_socket_directories = ''")
  expect(text).toContain("shared_buffers = '128MB'")
  expect(text).toContain("timezone = 'America/Chicago'")
  expect(text).not.toMatch(/include|archive|preload/)
  expect(databaseSettings({})).not.toContain('timezone')
  expect(signInRules().split('\n').filter((line) => line && !line.startsWith('#'))).toEqual(['host all all 127.0.0.1/32 scram-sha-256', 'host all all ::1/128 scram-sha-256'])
})

test('the database starts no helper processes for one question: on Windows that takes longer than the question', () => {
  expect(databaseSettings(product.database)).toContain("max_parallel_workers_per_gather = '0'")
})

test('the time zone of the computer is used when the database knows it', () => {
  write('share/timezone/America/Chicago', 'x')
  write('share2/postgresql/timezone/Europe/Berlin', 'x')
  expect(zoneForDatabase(path.join(folder, 'share'), 'America/Chicago')).toBe('America/Chicago')
  expect(zoneForDatabase(path.join(folder, 'share2'), 'Europe/Berlin')).toBe('Europe/Berlin')
  expect(zoneForDatabase(path.join(folder, 'share'), 'Moon/Base')).toBeNull()
  expect(zoneForDatabase(path.join(folder, 'share'), '../share/timezone/America/Chicago')).toBeNull()
})

test('what postmaster.pid says', () => {
  expect(markOf('4711\nC:/data\n1766880000\n50123\n\n127.0.0.1\n  5432001   0\nready   \n')).toEqual({ pid: 4711, port: 50123, status: 'ready' })
  expect(markOf('4711\nC:/data\n1766880000\n50123\n\n127.0.0.1\n  5432001   0\nstarting\n')?.status).toBe('starting')
  expect(markOf('4711\n')).toEqual({ pid: 4711, port: null, status: '' })
  expect(markOf('')).toBeNull()
  expect(markOf('not a number')).toBeNull()
})

test('only the database of this program counts as its own', async () => {
  const postgres = process.platform === 'win32' ? 'C:\\Programs\\suite\\resources\\runtime\\postgres\\bin\\postgres.exe' : '/Applications/Suite.app/Contents/Resources/runtime/postgres/bin/postgres'
  const data = process.platform === 'win32' ? 'C:\\Users\\A\\AppData\\Local\\Suite\\database' : '/Users/a/Library/Application Support/Suite/database'
  expect(isOurs({ file: postgres, command: `"${postgres.replaceAll('\\', '/')}" -D "${data.replaceAll('\\', '/')}" -p 50123` }, postgres, [data])).toBe(true)
  // Another PostgreSQL on the same computer that happens to have the number from an old postmaster.pid.
  expect(isOurs({ file: postgres.replace('suite', 'PostgreSQL').replace('Suite', 'PostgreSQL'), command: `postgres -D "${data}"` }, postgres, [data])).toBe(false)
  expect(isOurs({ file: postgres, command: `"${postgres}" -D "D:/other/database"` }, postgres, [data])).toBe(false)
  expect(isOurs(null, postgres, [data])).toBe(false)
  expect(isOurs(undefined, postgres, [data])).toBe(false)
  // The computer tells what runs under a number: this test itself.
  const me = await processDetails(process.pid)
  expect(path.basename(me?.file ?? '').toLowerCase()).toBe(path.basename(process.execPath).toLowerCase())
  expect(me?.command).toContain('vitest')
  expect(await processDetails(0x7ffffff0)).toBeNull()
}, 60_000)

test('an old postmaster.pid that names another program\'s process is deleted, and that process is told nothing', async () => {
  const places = dataPlaces(path.join(folder, 'home'))
  // No database program is in this folder: asking one to stop the process would fail loudly.
  const postgres = new Postgres(path.join(folder, 'no programs here'), path.join(folder, 'share'), places)
  write('home/database/PG_VERSION', '16')
  write('home/database/postmaster.pid', `${process.pid}\n${places.database}\n1766880000\n50123\n\n127.0.0.1\n  5432001   0\nready   \n`)
  await postgres.stop()
  expect(there('home/database/postmaster.pid')).toBe(false)
  postgres.stopAtOnce()
  write('home/database/postmaster.pid', `${process.pid}\n`)
  postgres.stopAtOnce()
  expect(there('home/database/postmaster.pid')).toBe(true)
}, 60_000)

test('a process that Windows does not name is "not known", never a stranger, and its mark is never deleted', async () => {
  expect(fromPowerShell('none\r\n')).toBeNull()
  expect(fromPowerShell('file C%3A%5CPrograms%5Cpostgres.exe\r\ncommand %22C%3A%2FPrograms%2Fpostgres.exe%22%20-D%20x\r\n')).toEqual({ file: 'C:\\Programs\\postgres.exe', command: '"C:/Programs/postgres.exe" -D x' })
  // There is such a process, but Windows gives neither its file nor its command: it does so for a process of another user or of Windows itself.
  expect(fromPowerShell('file \r\ncommand \r\n')).toBeUndefined()
  expect(fromPowerShell('file C%3A%5CPrograms%5Cpostgres.exe\r\ncommand \r\n')).toBeUndefined()
  expect(fromPowerShell('')).toBeUndefined()
  expect(fromPowerShell('file %E0%A4%A\r\ncommand x\r\n')).toBeUndefined()
  if (process.platform !== 'win32') return
  // Process 4 is Windows itself, on every Windows computer: it runs, and Windows does not tell its file.
  expect(await processDetails(4)).toBeUndefined()
  const places = dataPlaces(path.join(folder, 'home'))
  const postgres = new Postgres(path.join(folder, 'no programs here'), path.join(folder, 'share'), places)
  write('home/database/PG_VERSION', '16')
  const mark = `4\n${places.database}\n1766880000\n50123\n\n127.0.0.1\n  5432001   0\nready   \n`
  write('home/database/postmaster.pid', mark)
  // It could be this program's database, still running: so it is not stopped by guessing, and its mark stays.
  await expect(postgres.stop()).rejects.toThrow(DatabaseDown)
  await expect(postgres.stop()).rejects.toThrow('The computer doesn\'t tell whether the database still runs. Restart the computer')
  postgres.stopAtOnce()
  expect(read('home/database/postmaster.pid')).toBe(mark)
  // Neither does a start delete it. (The start itself fails here, because this folder holds no database programs.)
  write('home/database-password', 'x')
  await postgres.start().catch(() => {})
  expect(read('home/database/postmaster.pid')).toBe(mark)
  expect(postgres.gone()).toBe(false)
}, 120_000)

test('whether the database has ended is seen from its mark', () => {
  const places = dataPlaces(path.join(folder, 'home'))
  const postgres = new Postgres(path.join(folder, 'no programs here'), path.join(folder, 'share'), places)
  expect(postgres.gone()).toBe(true)
  write('home/database/postmaster.pid', `${process.pid}\n`)
  expect(postgres.gone()).toBe(false)
  write('home/database/postmaster.pid', `${0x7ffffff0}\n`)
  expect(postgres.gone()).toBe(true)
})

test('a new database takes its capital letters from UTF-8 rules and sorts byte by byte', () => {
  expect(languageOfNewDatabase('win32')).toEqual(['-E', 'UTF8', '--locale=C', '--lc-ctype=en-US'])
  expect(languageOfNewDatabase('darwin')).toEqual(['-E', 'UTF8', '--locale=C', '--lc-ctype=en_US.UTF-8'])
})

test('the server gets nothing meant for another database, another Node.js, the window program or the encryption library', () => {
  const env = serverEnvironment({ Path: 'C:\\Windows', PGSSLMODE: 'require', pgoptions: '-c x=y', PGAPPNAME: 'a', NODE_TLS_REJECT_UNAUTHORIZED: '0', NODE_OPTIONS: '--inspect', NODE_EXTRA_CA_CERTS: 'x', NODE_ENV: 'development', ELECTRON_RUN_AS_NODE: '1', npm_config_cache: 'x', OPENSSL_CONF: 'C:\\x\\openssl.cnf', openssl_modules: 'C:\\x', SSL_CERT_FILE: 'x.pem', SSL_CERT_DIR: 'x', HTTPS_PROXY: 'http://proxy.example.com:8080', TZ: 'America/Chicago', EMPTY: undefined }, { PORT: '4620', DATABASE_URL: 'postgres://x' })
  expect(env).toEqual({ Path: 'C:\\Windows', HTTPS_PROXY: 'http://proxy.example.com:8080', TZ: 'America/Chicago', PORT: '4620', DATABASE_URL: 'postgres://x', NODE_ENV: 'production' })
  // The database's own programs get the rest of the person's settings, in English, without those two kinds.
  expect(environment({ Path: 'C:\\Windows', PGDATA: 'D:\\other', pgport: '1', OPENSSL_CONF: 'x', SSL_CERT_FILE: 'x', LANG: 'de_DE.UTF-8', TZ: 'America/Chicago' })).toEqual({ Path: 'C:\\Windows', TZ: 'America/Chicago', LC_ALL: 'C', LANG: 'C' })
  // A setting that sends the server to a stand-in instead of the real place is named, so that each start can write it down.
  expect(testSettings({ SEC_TEST_ADDRESS: 'http://127.0.0.1:4999', OTHER_TEST_ADDRESS: '', TEST_ADDRESS_OF: 'x', Path: 'x' })).toEqual(['SEC_TEST_ADDRESS'])
})

test('what a server that did not start wrote about the reason', () => {
  const newer = 'This data was last used by a newer version of Sales Suite. Install that version or a newer one. Nothing was changed.'
  const line = (more: object) => JSON.stringify({ at: '2026-01-01T00:00:00.000Z', level: 'error', message: 'Could not start', ...more })
  expect(reasonIn(`${JSON.stringify({ message: 'Starting', version: '1.0.0' })}\n${line({ why: newer, error: 'NewerData', where: [] })}\n`)).toEqual({ why: 'newer', sentence: newer })
  // Only this sentence of the server is shown to the person. Another one, about settings, is for whoever set the server up.
  expect(reasonIn(line({ why: 'These settings are missing: DATABASE_URL', error: 'Error', where: [] }))).toBeNull()
  expect(reasonIn(line({ why: `This data was last used by a newer version of ${'x'.repeat(500)}`, error: 'NewerData' }))).toBeNull()
  // The address: in use by another program, or kept back by the computer.
  expect(reasonIn(line({ error: 'Error', code: 'EADDRINUSE', where: ['at Server.setupListenHandle [as _listen2] (node:net:1918:21)'] }))).toEqual({ why: 'address' })
  expect(reasonIn(line({ error: 'Error', code: 'EACCES', where: ['at Server.setupListenHandle [as _listen2] (node:net:1918:21)'] }))).toEqual({ why: 'address' })
  expect(reasonIn('{"level":"error","where":"start","message":"listen EACCES: permission denied 127.0.0.1:4610"}\r\n')).toEqual({ why: 'address' })
  expect(reasonIn('Error: listen EADDRINUSE: address already in use 127.0.0.1:4620\n    at Server.setupListenHandle')).toEqual({ why: 'address' })
  // A file that may not be read has the same code, and is no fault of the address.
  expect(reasonIn(line({ error: 'Error', code: 'EACCES', where: ['at Object.openSync (node:fs:562:18)'] }))).toBeNull()
  expect(reasonIn('Migration 0002 failed\n')).toBeNull()
  expect(reasonIn('')).toBeNull()
})

test.runIf(process.platform === 'win32')('two names of one folder are known as one', () => {
  expect(sameName('C:\\Users\\Ana\\ERISA Suite', 'c:/users/ANA/erisa suite/')).toBe(true)
  expect(sameName('C:\\Users\\Ana\\ERISA Suite', 'C:\\Users\\Ana\\ERISA Suite 2')).toBe(false)
  expect(sameName('Q:\\ERISA Suite', 'C:\\ERISA Suite')).toBe(false)
})

test('a folder with other letters gets a name PostgreSQL can open', () => {
  const plain = plainPath(folder)
  writeFileSync(path.join(plain, 'x'), '1')
  expect(read('x')).toBe('1')
  // eslint-disable-next-line no-control-regex
  if (process.platform === 'win32') expect(plain).toMatch(/^[\x00-\x7f]*$/)
  expect(plainPath(folder)).toBe(plain)
})

test('the start picture shows text as text', () => {
  expect(startPage('A & B', '<b>', 'data:,')).toContain('<h1>A &amp; B</h1><p role="status">&lt;b&gt;</p>')
})

test('only what the programs use stays of PostgreSQL, and every library has its notice', () => {
  for (const name of ['plpgsql', 'dict_snowball', 'pg_trgm', 'utf8_and_win', 'euc_jp_and_sjis', 'latin_and_mic', 'libpqwalreceiver', 'pgoutput']) expect(KEPT_MODULES.test(name), name).toBe(true)
  for (const name of ['plperl', 'plpython3', 'pltcl', 'plugin_debugger', 'system_stats', 'uuid-ossp', 'pgxml', 'test_parser', 'libecpg', 'libpq', 'dblink', 'pgcrypto', 'adminpack', 'file_fdw']) expect(KEPT_MODULES.test(name), name).toBe(false)
  expect(['pg_trgm.control', 'pg_trgm--1.5--1.6.sql', 'plpgsql--1.0.sql', 'plperl.control', 'uuid-ossp--1.1.sql', 'pg_trgm_extra.control'].filter((name) => KEPT_EXTENSIONS.test(name))).toEqual(['pg_trgm.control', 'pg_trgm--1.5--1.6.sql', 'plpgsql--1.0.sql'])
  const notices = { 'postgres.exe': 'PostgreSQL.txt', 'libpq.5.dylib': 'PostgreSQL.txt', 'icuuc67.dll': 'ICU.txt', 'libicudata.68.dylib': 'ICU.txt', 'libcrypto-3-x64.dll': 'OpenSSL.txt', 'libssl.3.dylib': 'OpenSSL.txt', 'libxml2.dll': 'libxml2.txt', 'zlib1.dll': 'zlib.txt', 'libz.1.4.dylib': 'zlib.txt', 'liblz4.dll': 'LZ4.txt', 'libzstd.1.dylib': 'Zstandard.txt', 'libintl-9.dll': 'libiconv and gettext (LGPL 2.1).txt', 'libiconv.2.dylib': 'libiconv and gettext (LGPL 2.1).txt', 'libkrb5.3.3.dylib': 'MIT Kerberos.txt', 'vcruntime140_1.dll': 'Microsoft Visual C++ runtime.txt' }
  for (const [name, notice] of Object.entries(notices)) {
    expect(noticeFor(name), name).toBe(notice)
    expect(readFileSync(path.join(import.meta.dirname, '../licences', notice)).length, notice).toBeGreaterThan(200)
  }
  for (const name of ['libcurl.dll', 'libxslt.dll', 'libuuid.1.1.dylib', 'wxbase3212u_vc_x64_custom.dll']) expect(noticeFor(name), name).toBeNull()
})

test('the notices of the packages inside the window program are up to date', async () => {
  const notices = await bundle({ write: false }) as string
  expect(readFileSync(path.join(import.meta.dirname, '../licences/Window program packages.txt'), 'utf8').replaceAll('\r\n', '\n')).toBe(notices)
  for (const name of ['yauzl']) expect(notices).toMatch(new RegExp(`^${name} \\d+\\.\\d+\\.\\d+ \\(MIT\\)$`, 'm'))
})
