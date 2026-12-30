import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { dataPlaces, programPlaces } from '../src/places.js'
import { product } from '../src/product.js'
import type { Health } from '../src/server.js'
import * as electron from './electron.js'

// The window program itself (src/main.ts) with the real code for the database's folder. Electron, the server and the
// database's own programs are stand-ins: `initdb` makes a folder with the one file that counts, `pg_ctl` does what a test asks.
const stand = vi.hoisted(() => ({ databaseStarts: true, marks: false, making: () => {}, serverStarts: async () => {}, ran: [] as string[], health: null as unknown, electron: null as unknown }))
vi.mock('electron', () => stand.electron as object)
vi.mock('../src/pdf.js', () => ({ startPrinter: async () => ({ url: 'http://127.0.0.1:1/', close() {} }) }))
vi.mock('../src/run.js', async (real) => ({
  ...await real<typeof import('../src/run.js')>(),
  wait: (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, Math.min(ms, 20)) }),
  run: async (program: string, args: string[]) => {
    const { mkdirSync: make, writeFileSync: write } = await import('node:fs')
    const name = program.replace(/^.*[\\/]|\.exe$/g, ''), folder = args[args.indexOf('-D') + 1]!
    stand.ran.push(`${name} ${name === 'pg_ctl' ? args[0] : ''}`.trim())
    if (name === 'initdb') { make(folder, { recursive: true }); write(`${folder}/PG_VERSION`, '16'); stand.making(); return 0 }
    if (args[0] === 'start' && stand.marks) write(`${folder}/postmaster.pid`, `${process.pid}\n${folder}\n1\n50123\n\n127.0.0.1\n\nready\n`)
    return stand.databaseStarts ? 0 : 1
  },
  runNow: (program: string, args: string[]) => { stand.ran.push(`at once: ${program.replace(/^.*[\\/]|\.exe$/g, '')} ${args[0]}`); return 0 },
}))
vi.mock('../src/server.js', async (real) => ({
  ...await real<typeof import('../src/server.js')>(),
  health: async () => stand.health,
  Server: class { running = true; token = 't'; onCrash = () => {}; async clearPort() { return true } async start() { await stand.serverStarts() } async stop() {} endAtOnce() {} },
}))

// The same stand-in for every start, although the program's own files are read anew each time.
stand.electron = electron
const { app, fresh, seen } = electron
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

const could = `${product.title} could not start`, EMPTY = 'Start with an empty database'
let folder: string, data: string, resources: string
const until = async (what: () => unknown) => { await vi.waitFor(() => { expect(what()).toBeTruthy() }, { timeout: 40_000, interval: 20 }) }
const box = async (at: number) => { await until(() => seen.boxes.length > at); return seen.boxes[at]! }
const pageWindow = async () => { const find = () => seen.windows.find((one) => one.webContents.url.startsWith('http')); await until(() => find()?.isVisible()); return find()! }
/** Starts the program as the computer does: its file runs from the beginning. */
const start = async () => { fresh(data, folder); vi.resetModules(); await import('../src/main.js') }
const end = async () => { app.emit('second-instance', {}, ['--quit'], '', null); await until(() => seen.exit !== null) }

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'window-test-'))
  data = path.join(folder, 'home')
  resources = path.join(folder, 'resources')
  const parts = programPlaces(resources), exe = process.platform === 'win32' ? '.exe' : ''
  for (const file of [...['initdb', 'pg_ctl', 'postgres'].map((name) => path.join(parts.postgresBin, name + exe)), parts.node, parts.server, parts.logo]) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, '') }
  Object.assign(stand, { databaseStarts: true, marks: false, making: () => {}, serverStarts: async () => {}, ran: [], health: { ok: true, app: product.name, busy: false } satisfies Health })
})
afterEach(async () => { if (seen.exit === null) await end(); rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })

/** A data folder with a database in it, and a password. */
function filled() {
  const places = dataPlaces(data)
  mkdirSync(places.database, { recursive: true })
  writeFileSync(path.join(places.database, 'PG_VERSION'), '16')
  writeFileSync(path.join(places.database, 'mine'), 'my work')
  writeFileSync(places.password, 'the old password')
  return places
}
const asides = () => readdirSync(data).filter((name) => name.startsWith('database-damaged-'))

test('a start with an empty database that fails too brings the old database back', async () => {
  const places = filled()
  stand.databaseStarts = false
  await start()
  ;(await box(0)).answer(EMPTY)
  const second = await box(1)
  expect(second.message).toBe(could)
  // Tried once, it is not offered again.
  expect(second.buttons).not.toContain(EMPTY)
  second.answer('Close')
  await until(() => seen.exit !== null)
  expect(readFileSync(path.join(places.database, 'mine'), 'utf8')).toBe('my work')
  expect(readFileSync(places.password, 'utf8')).toBe('the old password')
  expect(readdirSync(data).filter((name) => /^database|put-aside/.test(name)).sort()).toEqual(['database', 'database-password'])
  // What was in the way is gone: the next start opens what the person had, and has nothing to tell.
  stand.databaseStarts = true
  await start()
  await pageWindow()
  expect(readFileSync(path.join(places.database, 'mine'), 'utf8')).toBe('my work')
  expect(seen.boxes).toEqual([])
})

test('a database that was put aside is told at the first start that works, also after a start that failed or was cut off, and only once', async () => {
  const places = filled()
  // Not a database any more: the program puts the folder aside by itself. Then the new one can't be made.
  rmSync(path.join(places.database, 'PG_VERSION'))
  stand.making = () => { throw new Error('The disk is full.') }
  await start()
  const failed = await box(0), [aside] = asides()
  expect(failed.message).toBe(could)
  expect(failed.detail).toContain(`Your database was put aside. Nothing was deleted: it is in the folder\n${path.join(data, aside!)}`)
  failed.answer('Close')
  await until(() => seen.exit !== null)
  stand.making = () => {}
  await start()
  const told = await box(0)
  expect(told.message).toBe('The database could not be read')
  expect(told.detail).toContain(`Nothing was deleted: what was there is now in the folder\n${path.join(data, aside!)}\n`)
  expect(readFileSync(path.join(data, aside!, 'database', 'mine'), 'utf8')).toBe('my work')
  expect(readFileSync(path.join(data, aside!, 'database-password'), 'utf8')).toBe('the old password')
  told.answer('OK')
  await until(() => !existsSync(places.aside))
  await end()
  await start()
  await pageWindow()
  expect(seen.boxes).toEqual([])
})

test.runIf(product.withDatabase.includes('files'))('putting aside that was cut off after the database is finished before a new database is made', async () => {
  const places = filled(), aside = path.join(data, 'database-damaged-2026-01-02-030405')
  mkdirSync(path.join(places.server, 'files'), { recursive: true })
  writeFileSync(path.join(places.server, 'files', 'contract'), 'signed')
  mkdirSync(aside)
  renameSync(places.database, path.join(aside, 'database'))
  writeFileSync(places.aside, JSON.stringify([{ folder: aside, damaged: false }]))
  await start()
  expect((await box(0)).message).toBe('The database was put aside')
  expect(readFileSync(path.join(aside, 'data', 'files', 'contract'), 'utf8')).toBe('signed')
  expect(existsSync(path.join(places.server, 'files'))).toBe(false)
})

test('the empty database that was asked for opens, and the folder with the old one is told', async () => {
  const places = filled()
  stand.databaseStarts = false
  await start()
  const first = await box(0)
  stand.databaseStarts = true
  first.answer(EMPTY)
  const told = await box(1), [aside] = asides()
  expect([told.message, told.detail]).toEqual(['The database was put aside', `Nothing was deleted: it is in the folder\n${path.join(data, aside!)}\n\nRestore your last backup now: File, Restore.`])
  expect(existsSync(path.join(places.database, 'mine'))).toBe(false)
  expect(readFileSync(path.join(data, aside!, 'database-password'), 'utf8')).toBe('the old password')
  await pageWindow()
})

test.runIf(process.platform === 'win32')('a virus scanner that still looks at the new database only delays the first start', async () => {
  const places = dataPlaces(data)
  stand.making = () => { const file = openSync(path.join(`${places.database}-new`, 'PG_VERSION'), 'r'); setTimeout(() => { closeSync(file) }, 600) }
  await start()
  await pageWindow()
  expect(seen.boxes).toEqual([])
  expect(existsSync(path.join(places.database, 'PG_VERSION'))).toBe(true)
})

test('a part of the program that is missing is named, and no empty database is offered for it', async () => {
  const places = filled(), exe = process.platform === 'win32' ? '.exe' : '', gone = path.join(programPlaces(resources).postgresBin, `postgres${exe}`)
  rmSync(gone)
  await start()
  const said = await box(0)
  expect(said.message).toBe(could)
  expect(said.detail).toMatch(/^A part of .* is missing or may not run: .*postgres(\.exe)?\. A virus scanner may have removed or blocked it\. Install .* again over the old one\. Your data stays\./)
  expect(said.buttons).toEqual(['Close'])
  expect(existsSync(path.join(places.database, 'mine'))).toBe(true)
  said.answer('Close')
  await until(() => seen.exit !== null)
})

test('a page whose process ends by itself is told and shown again, and a window out of sight loads it again without a word', async () => {
  await start()
  const window = await pageWindow(), before = window.webContents.loads
  window.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
  window.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
  const said = await box(0)
  expect([said.message, said.detail, said.buttons]).toEqual(['This page stopped unexpectedly', 'What you saved is safe. What you typed and did not save yet is lost.', ['Show it again', 'Close the window']])
  said.answer('Show it again')
  await until(() => window.webContents.loads === before + 1)
  window.hide()
  window.webContents.emit('render-process-gone', {}, { reason: 'oom', exitCode: 1 })
  expect(window.webContents.loads).toBe(before + 2)
  window.show()
  window.webContents.emit('render-process-gone', {}, { reason: 'oom', exitCode: 1 })
  ;(await box(1)).answer('Close the window')
  await until(() => seen.exit !== null)
  expect(seen.boxes).toHaveLength(2)
})

test.runIf(product.staysWhileBusy)('a load that failed while the window was closed is not told as loaded', async () => {
  for (const [problem, notice] of [[null, 'The work is done.'], ['The load stopped before its end.', 'The load stopped before its end.']] as const) {
    stand.health = { ok: true, app: product.name, busy: true } satisfies Health
    await start()
    ;(await pageWindow()).close()
    ;(await box(0)).answer('OK')
    stand.health = { ok: true, app: product.name, busy: false, problem } satisfies Health
    await until(() => seen.exit !== null)
    expect(seen.notices).toEqual([notice])
  }
})

test('a second double-click after the start picture was closed shows it again', async () => {
  let goOn = () => {}
  stand.serverStarts = () => new Promise<void>((resolve) => { goOn = resolve })
  await start()
  await until(() => seen.windows[0]?.isVisible())
  seen.windows[0]!.destroy()
  app.emit('second-instance', {}, [], '', { token: 'x' })
  expect(seen.windows).toHaveLength(1)
  await until(() => stand.ran.includes('pg_ctl start'))
  await until(() => { goOn(); return seen.windows.some((one) => one.webContents.url.startsWith('http')) })
})

test('in the last seconds before the computer switches off, a database that this copy started is stopped without asking about it first', async () => {
  const { Postgres } = await import('../src/postgres.js'), parts = programPlaces(resources)
  const postgres = new Postgres(parts.postgresBin, parts.postgresShare, dataPlaces(data))
  // The mark names this test, so whoever asks the computer hears of another program.
  stand.marks = true
  await postgres.start()
  postgres.stopAtOnce()
  expect(stand.ran).toEqual(['initdb', 'pg_ctl start', 'at once: pg_ctl stop'])
  rmSync(path.join(data, 'database', 'postmaster.pid'))
  seen.exit = 0
})
