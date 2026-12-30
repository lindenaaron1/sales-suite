import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { dataPlaces, programPlaces, type DataPlaces } from '../src/places.js'
import { product } from '../src/product.js'
import * as electron from './electron.js'
import { SERVER, TEXT } from './team-commands.js'

// The window program itself (src/main.ts) when it joins a team and leaves it again. Electron, the database's programs and the
// server are stand-ins. The server's command for the text is a small file that is run for real. `stand.did` holds, in their
// order, what was started and stopped, and with each start what had been deleted by then of the things the pages kept.
const stand = vi.hoisted(() => ({ did: [] as string[], health: null as unknown, stopFails: 0, joinFails: false, deleted: (): string => '', electron: null as unknown }))
vi.mock('electron', () => stand.electron as object)
vi.mock('../src/pdf.js', () => ({ startPrinter: async () => ({ url: 'http://127.0.0.1:1/', close() {} }) }))
// The file that gives a page its one request to the window program is made when the program is built. Here it counts as there.
vi.mock('node:fs', async (real) => {
  const fs = await real<typeof import('node:fs')>()
  const existsSync = (file: string) => /[\\/]preload\.cjs$/.test(String(file)) || fs.existsSync(file)
  return { ...fs, default: { ...fs, existsSync }, existsSync }
})
// The program's own Node.js is an empty file here: its commands run with the Node.js of the test.
vi.mock('node:child_process', async (real) => {
  const actual = await real<typeof import('node:child_process')>()
  const spawn = ((file: string, ...rest: unknown[]) => (actual.spawn as (...all: unknown[]) => unknown)(/[\\/]runtime[\\/]node[\\/]node(\.exe)?$/.test(file) ? process.execPath : file, ...rest)) as typeof actual.spawn
  return { ...actual, default: { ...actual, spawn }, spawn }
})
vi.mock('../src/run.js', async (real) => ({
  ...await real<typeof import('../src/run.js')>(),
  wait: (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, Math.min(ms, 20)) }),
  run: async (program: string, args: string[]) => {
    const { mkdirSync: make, writeFileSync: write } = await import('node:fs')
    const name = program.replace(/^.*[\\/]|\.exe$/g, ''), folder = args[args.indexOf('-D') + 1]!
    if (name === 'initdb') { make(folder, { recursive: true }); write(`${folder}/PG_VERSION`, '16'); return 0 }
    stand.did.push(`database ${args[0]}`)
    return 0
  },
  runNow: () => 0,
}))
vi.mock('../src/server.js', async (real) => {
  const actual = await real<typeof import('../src/server.js')>()
  const { product: made } = await import('../src/product.js')
  return {
    ...actual,
    health: async () => stand.health,
    Server: class {
      running = false
      token = 't'
      onCrash = () => {}
      async clearPort() { return true }
      async start() { stand.did.push(`own server, deleted before: ${stand.deleted()}`); this.running = true; stand.health = { ok: true, app: made.name, busy: false } }
      async join() {
        if (stand.joinFails) throw new actual.ServerDown('The door to the main computer did not start.', 'unknown')
        stand.did.push(`door to the team, deleted before: ${stand.deleted()}`)
        this.running = true
        stand.health = { ok: true, app: made.name, busy: false, joined: true, main: 'here', mainName: 'FRONT-DESK', mainVersion: '1.0.0' }
      }
      async stop() {
        if (stand.stopFails > 0) { stand.stopFails -= 1; throw new Error('The server did not stop.') }
        if (this.running) stand.did.push('server stop')
        this.running = false
        stand.health = null
      }
      endAtOnce() {}
    },
  }
})

stand.electron = electron
const { app, fresh, seen } = electron
stand.deleted = () => seen.cleared.join(' ')
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

type Item = { label?: string; submenu?: Item[]; click?: () => void }
const ALL = 'cache code storage passwords'
const could = `${product.title} could not start`
const notDeleted = `What the pages of ${product.title} kept on this computer could not be deleted, so it does not start: a page of a team could otherwise run with your own data. Start ${product.title} again. It deletes first, and shows a page only then.`
let folder: string, data: string, places: DataPlaces
const until = async (what: () => unknown) => { await vi.waitFor(() => { expect(what()).toBeTruthy() }, { timeout: 40_000, interval: 20 }) }
const pause = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms) })
const box = async (at: number) => { await until(() => seen.boxes.length > at); return seen.boxes[at]! }
const pageWindow = async () => { const find = () => seen.windows.find((one) => one.webContents.url.startsWith('http')); await until(() => find()?.isVisible()); return find()! }
/** Starts the program as the computer does: its file runs from the beginning. `before` sets what the computer around it is like. */
const start = async (before: () => void = () => {}) => { fresh(data, folder); before(); stand.did.length = 0; vi.resetModules(); await import('../src/main.js') }
const end = async () => { app.emit('second-instance', {}, ['--quit'], '', null); await until(() => seen.exit !== null) }
/** What the person picks in the menu. */
function choose(label: string): void {
  const find = (items: Item[]): Item | undefined => { for (const one of items) { if (one.label === label) return one; const inside = one.submenu && find(one.submenu); if (inside) return inside } return undefined }
  const found = find(seen.menu as Item[])
  if (!found?.click) throw new Error(`The menu has no "${label}".`)
  found.click()
}
const joined = () => { mkdirSync(data, { recursive: true }); writeFileSync(places.joined, '{}') }
const startsOf = () => stand.did.filter((one) => /^(own server|door to the team|database start)/.test(one))

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'team-window-'))
  data = path.join(folder, 'home')
  places = dataPlaces(data)
  const parts = programPlaces(path.join(folder, 'resources')), exe = process.platform === 'win32' ? '.exe' : ''
  for (const file of [...['initdb', 'pg_ctl', 'postgres'].map((name) => path.join(parts.postgresBin, name + exe)), parts.node, parts.logo]) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, '') }
  mkdirSync(path.dirname(parts.server), { recursive: true })
  writeFileSync(parts.server, SERVER)
  Object.assign(stand, { did: [], health: null, stopFails: 0, joinFails: false })
})
afterEach(async () => { if (seen.exit === null) await end(); rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })

test('joining a team deletes everything the pages kept before a page of the team is shown, starts no database, and gives those pages no request to the window program', async () => {
  await start()
  const own = await pageWindow()
  expect(own.options.webPreferences?.preload).toMatch(/[\\/]preload\.cjs$/)
  expect(startsOf()).toEqual(['database start', 'own server, deleted before: '])
  stand.did.length = 0
  seen.clipboard = TEXT
  choose('Join a team…');
  (await box(0)).answer('Join')
  const sure = await box(1)
  expect(sure.message).toBe('Join the team on the computer "FRONT-DESK"?')
  // Until the person has said yes, everything is as it was.
  expect([stand.did, own.isDestroyed(), existsSync(places.joined)]).toEqual([[], false, false])
  sure.answer('Join')
  await until(() => startsOf().length > 0)
  const team = await pageWindow()
  expect(own.isDestroyed()).toBe(true)
  expect(team).not.toBe(own)
  // The program's own server is stopped, and neither it nor the database is started for the team's data.
  expect(stand.did.filter((one) => one !== 'database stop')).toEqual(['server stop', `door to the team, deleted before: ${ALL}`])
  expect(team.options.webPreferences?.preload).toBeUndefined()
  expect(team.webContents.url).toBe(`http://127.0.0.1:${product.port}/invitation#one-time_token.123`)
  expect(JSON.parse(readFileSync(places.joined, 'utf8'))).toEqual({ name: 'FRONT-DESK' })
  expect([existsSync(places.forget), seen.clipboard, seen.boxes.length]).toEqual([false, '', 2])
})

test('leaving the team signs out, deletes everything the pages of the team kept, and only then shows the person\'s own data', async () => {
  joined()
  await start()
  const team = await pageWindow()
  expect(team.options.webPreferences?.preload).toBeUndefined()
  // A program that joined starts no database of its own.
  expect(stand.did).toEqual(['door to the team, deleted before: '])
  stand.did.length = 0
  choose('Leave the team…');
  (await box(0)).answer('Leave the team')
  await until(() => startsOf().length > 1)
  const own = await pageWindow()
  expect(team.webContents.scripts.join()).toContain("fetch('/api/team/sign-out', { method: 'POST'")
  expect(stand.did.filter((one) => one !== 'database stop')).toEqual(['server stop', 'database start', `own server, deleted before: ${ALL}`])
  expect([existsSync(places.joined), existsSync(places.forget)]).toEqual([false, false])
  expect(own.options.webPreferences?.preload).toMatch(/[\\/]preload\.cjs$/)
  expect(own.webContents.url).toBe(`http://127.0.0.1:${product.port}/`)
})

test('when what the pages kept can\'t be deleted, no page is shown: the program says so and closes, and every later start deletes first', async () => {
  joined()
  await start()
  await pageWindow()
  stand.did.length = 0
  seen.clearFails = 'storage'
  choose('Leave the team…');
  (await box(0)).answer('Leave the team')
  const told = await box(1)
  expect(told.message).toBe(`${product.title} has to start again`)
  expect(told.detail).toBe(`${notDeleted}\n\nstorage did not work.`)
  expect(told.buttons).toEqual(['Close'])
  expect(startsOf()).toEqual([])
  told.answer('Close')
  await until(() => seen.exit !== null)
  expect(startsOf()).toEqual([])
  // The team is left, and the mark for the next start is on the disk.
  expect([existsSync(places.joined), existsSync(places.forget)]).toEqual([false, true])

  // The next start can't delete either: nothing starts, and the mark stays.
  await start(() => { seen.clearFails = 'cache' })
  const failed = await box(0)
  expect(failed.message).toBe(could)
  expect(failed.detail).toContain(`${notDeleted} (cache did not work.)`)
  expect(startsOf()).toEqual([])
  failed.answer('Close')
  await until(() => seen.exit !== null)
  expect(existsSync(places.forget)).toBe(true)

  // Then it works: deleted first, started afterwards, and nothing more to say.
  await start()
  await pageWindow()
  expect(startsOf()).toEqual(['database start', `own server, deleted before: ${ALL}`])
  expect([existsSync(places.forget), seen.boxes.length]).toEqual([false, 0])
})

test('when the program can\'t be stopped for joining, nothing is joined, and what the pages kept is deleted all the same', async () => {
  await start()
  await pageWindow()
  seen.clipboard = TEXT
  stand.stopFails = 1
  choose('Join a team…');
  (await box(0)).answer('Join');
  (await box(1)).answer('Join')
  const told = await box(2)
  expect([told.message, told.detail]).toEqual(['That did not work', 'The server did not stop.'])
  expect([seen.cleared.join(' '), existsSync(places.joined), existsSync(places.forget)]).toEqual([ALL, false, false])
  told.answer('OK')
  const again = await pageWindow()
  expect(again.webContents.url).toBe(`http://127.0.0.1:${product.port}/`)
  expect(again.options.webPreferences?.preload).toMatch(/[\\/]preload\.cjs$/)
  // The text was not used: it is still where the person copied it to.
  expect(seen.clipboard).toBe(TEXT)
})

test('a joined program that does not start offers leaving, and deletes what the pages of the team kept before it shows the own data', async () => {
  joined()
  stand.joinFails = true
  await start()
  const failed = await box(0)
  expect(failed.message).toBe(could)
  expect(failed.buttons).toEqual(['Close', 'Get the newest version', 'Leave the team'])
  expect(failed.detail).toContain(`"Leave the team" lets ${product.title} work for you alone again, with what you entered on this computer before you joined. To come back to the team, join again with a text from your admin.`)
  failed.answer('Leave the team')
  await pageWindow()
  expect(startsOf()).toEqual(['database start', `own server, deleted before: ${ALL}`])
  expect([existsSync(places.joined), existsSync(places.forget)]).toEqual([false, false])
})

test('the person is asked before the main computer of a team quits, and it quits when they say so', async () => {
  await start()
  await pageWindow()
  stand.health = { ok: true, app: product.name, busy: false, office: { on: true, keepAwake: false, others: 2 } }
  // The program looks every few seconds; here that is a moment.
  await pause(300)
  app.quit()
  const asked = await box(0)
  expect([asked.message, asked.buttons]).toEqual([`Others are working in ${product.title} on this computer`, ['Quit', 'Keep it open']])
  asked.answer('Keep it open')
  await pause(200)
  expect(seen.exit).toBeNull()
  app.quit();
  (await box(1)).answer('Quit')
  await until(() => seen.exit !== null)
})
