import { expect, test, type ElectronApplication } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, cpSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import yazl from 'yazl'
import { product } from '../src/product.js'
// @ts-expect-error a build script without types
import { noticeFor } from '../build/trim.mjs'
import {
  alive, answerNothing, answerWith, answersOffered, closeOutside, closeWindow, connections, containers, databaseLog, endAll, ended, endPlain, fileOf, fullName, installed, lastDatabaseEntry, lastMessage, menu, messages, minimizeWindow, newDataFolder, numberOf, onThisComputer, openOutside,
  outsideInto, pages, powershell, processes, programFolder, quit, removeDataFolder, resources, runPlain, sessionMessage, start, startedBy, startPlain, windowHandle, windowShown, windows, wordsOf,
} from './program.js'
import { makeOldBackup } from './old-backup.js'
import { thing } from './thing.js'

const seconds = (since: number) => ((Date.now() - since) / 1000).toFixed(1)
const noneLeft = (timeout = 30_000) => expect.poll(processes, { timeout, message: 'processes of the program still run' }).toEqual([])
/** The database was stopped in the clean way: its mark is gone, and the last thing its log says is the stop. */
function stoppedCleanly(data: string) {
  expect(existsSync(path.join(data, 'database', 'postmaster.pid')), 'the mark of a running database').toBe(false)
  expect(lastDatabaseEntry(data)).toContain('database system is shut down')
}
const listen = (server: Server, port: number) => new Promise<number>((resolve, reject) => { server.once('error', reject).listen(port, '127.0.0.1', () => resolve((server.address() as { port: number }).port)) })
const close = (server: Server) => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections() })
const saveTo = (app: ElectronApplication, file: string) => app.evaluate(({ dialog }, to) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: to })) as unknown as typeof dialog.showSaveDialog }, file)
const choose = (app: ElectronApplication, file: string) => app.evaluate(({ dialog }, from) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [from] })) as unknown as typeof dialog.showOpenDialog }, file)

const folders: string[] = []
const dataFolder = () => { const folder = newDataFolder(); folders.push(folder); return folder }
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const could = `${product.title} could not start`
const EMPTY = 'Start with an empty database', RESTORE = 'Restore a backup…', NEWEST = 'Get the newest version'
const emptyAdvice = `"${EMPTY}" puts the database aside (nothing is deleted) and starts with an empty one. Then restore your last backup with File, Restore.`
const restoreAdvice = `"${RESTORE}" puts a backup of yours in the place of the data right away.`
const newestAdvice = `"${NEWEST}" opens the download page: a newer version may have the repair.`
const replaceQuestion = { message: 'Replace what is in the program now?', detail: 'Everything you entered is replaced by what the backup holds. What you typed and did not save yet is lost too.\n\nRestore only a backup that you made yourself. A backup file from somebody else can do harm to your computer.' }
const unsavedQuestion = { message: 'Close without saving?', detail: 'What you typed is not saved yet.' }

/**
 * A server that can't go on with the data it finds writes a line and ends. The program's own server is made to do that at the
 * starts a test asks for: its file gets some lines in front, which look for the test's wish in the data folder. Without a wish
 * the server starts as ever, and after the tests its file is as it was.
 */
const serverFile = path.join(resources, 'program', 'server', 'server.mjs'), serverAsItWas = `${serverFile}.as-it-was`
const WISH = `{ const { existsSync, readFileSync, writeFileSync } = await import('node:fs'); const wish = (await import('node:path')).join(process.env.DATA_FOLDER ?? '.', '..', 'server-fails'); if (existsSync(wish)) { const { times, line } = JSON.parse(readFileSync(wish, 'utf8')); if (times > 0) { writeFileSync(wish, JSON.stringify({ times: times - 1, line })); console.log(line); await new Promise((resolve) => setTimeout(resolve, 3000)); process.exit(1) } } }\n`
function serverFails(data: string, times: number, line: string) {
  if (!existsSync(serverAsItWas)) {
    copyFileSync(serverFile, serverAsItWas)
    const text = readFileSync(serverFile, 'utf8'), at = text.startsWith('#!') ? text.indexOf('\n') + 1 : 0
    writeFileSync(serverFile, text.slice(0, at) + WISH + text.slice(at))
  }
  writeFileSync(path.join(data, 'server-fails'), JSON.stringify({ times, line }))
}
const putServerBack = () => { if (existsSync(serverAsItWas)) { copyFileSync(serverAsItWas, serverFile); rmSync(serverAsItWas) } }
const changesTheProgram = 'this test puts lines into a file of the program, which a Mac may refuse for a program in its Applications folder'

// What the program asks on another computer by itself goes to a made-up place on this computer, in every start of every test.
test.beforeAll(() => { putServerBack(); return openOutside(thing) })
test.afterAll(() => { putServerBack(); return closeOutside(thing) })
test.beforeEach(() => { expect(processes(), 'the program must be closed before the tests').toEqual([]) })
// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  // A test that failed in the middle must not make the next ones fail. Only processes of the tested program are ended.
  endAll()
  await noneLeft()
  for (const folder of folders.splice(0)) {
    // What the program wrote down goes with the result of a failed test, for whoever looks into it.
    if (info.status !== info.expectedStatus) try { cpSync(path.join(folder, 'logs'), path.join(info.outputDir, path.basename(folder).replace(/[^\w-]/g, '_')), { recursive: true }) } catch { /* it wrote nothing */ }
    removeDataFolder(folder)
  }
})

test('starts on an empty data folder, keeps what is saved, and leaves nothing running', async () => {
  const data = dataFolder()
  const before = containers()
  const begin = Date.now()
  let { app } = await start(data)
  let page = await pages(app)
  console.log(`First start, to the first page: ${seconds(begin)} s`)
  await expect(page).toHaveTitle(new RegExp(product.title))
  await thing.save(page, 'first thing')
  const version = await app.evaluate(({ app: a }) => a.getVersion())

  const running = processes()
  expect(running.some((p) => /postgres(\.exe)?$/.test(p))).toBe(true)
  // The server runs with the Node.js that came along, not with the window program's own.
  expect(running.map((p) => fileOf(p).toLowerCase())).toContain(path.join(resources, 'runtime', 'node', windows ? 'node.exe' : 'node').toLowerCase())
  if (windows) {
    const pid = numberOf(running.find((p) => p.endsWith('postgres.exe'))!)
    const loaded = powershell(`(Get-Process -Id ${pid}).Modules | Where-Object ModuleName -match '^(vcruntime140(_1)?|msvcp140)\\.dll$' | ForEach-Object FileName`).trim().split(/\r?\n/)
    expect(loaded.length).toBe(3)
    for (const file of loaded) expect(fullName(file).toLowerCase()).toContain(path.join(resources, 'runtime', 'postgres', 'bin').toLowerCase())
    const pids = running.map(numberOf).join(',')
    const open = powershell(`Get-NetTCPConnection -State Listen | Where-Object { $_.OwningProcess -in ${pids} } | ForEach-Object LocalAddress`).trim().split(/\r?\n/)
    expect([...new Set(open)]).toEqual(['127.0.0.1'])
    // Docker is not used: the program starts no Docker program, and it could not reach Docker's service either (see `environment`).
    expect(startedBy(await app.evaluate(() => process.pid)).filter((name) => /docker|wsl|podman/.test(name))).toEqual([])
  }
  if (thing.standIn) expect(await thing.standIn.zone(page)).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
  // The database knows the capital of a letter with dots, which it would not with the plain rules for letters.
  if (thing.standIn) expect(await thing.standIn.letters(page)).toEqual({ upper: 'Ü', lower: 'ü' })
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
  expect(JSON.parse(readFileSync(path.join(data, 'version.json'), 'utf8'))).toEqual({ version })

  const second = Date.now()
  ;({ app } = await start(data))
  page = await pages(app)
  console.log(`Second start, to the first page: ${seconds(second)} s`)
  expect(await thing.isThere(page, 'first thing')).toBe(true)
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
  expect(databaseLog(data)).not.toMatch(/was interrupted|not properly shut down/)
  expect(messages(data)).toEqual([])
  // On a computer where nothing else uses Docker (the release's runner) the list of containers is the same as before.
  if (process.env.CI) expect(containers()).toEqual(before)
})

test('the line that the program shows for a person\'s AI, put into a terminal, connects one', async () => {
  test.skip(!thing.ai, 'this program has no connection for an AI')
  const data = dataFolder()
  const { app } = await start(data)
  const page = await pages(app)
  const words = wordsOf(await thing.ai!.line(page))
  const parts = words.slice(words.indexOf('--') + 1)
  // Only files that came along: whoever installed the program has no Node.js of their own.
  const files = [path.join(resources, 'runtime', 'node', windows ? 'node.exe' : 'node'), path.join(resources, 'program', 'mcp.mjs')]
  expect(parts.map((file) => fullName(file).toLowerCase())).toEqual(files.map((file) => fullName(file).toLowerCase()))
  await thing.ai!.tried(page, parts)
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
})

test('opens only its own pages inside and has no way into the computer', async () => {
  const data = dataFolder()
  const { app } = await start(data)
  const page = await pages(app)
  await app.evaluate(({ shell }) => { const g = globalThis as unknown as { outside: string[] }; g.outside = []; shell.openExternal = async (url) => { g.outside.push(url) } })
  await page.evaluate(() => {
    window.open('https://example.com/new')
    window.open('mailto:somebody@example.com')
    window.open('file:///C:/Windows/win.ini')
    const frame = document.createElement('iframe')
    frame.src = 'https://example.com/frame'
    document.body.append(frame)
    setTimeout(() => { location.href = 'https://example.com/same' }, 300)
  })
  // Links to outside go to the normal browser, and a file of the computer goes nowhere.
  await expect.poll(async () => (await app.evaluate(() => (globalThis as unknown as { outside: string[] }).outside)).sort()).toEqual(['https://example.com/new', 'https://example.com/same', 'mailto:somebody@example.com'])
  expect(page.url()).toContain(`127.0.0.1:${product.port}`)
  expect(page.frames().map((frame) => frame.url()).filter((url) => url.includes('example.com'))).toEqual([])
  expect(await page.evaluate(() => typeof (globalThis as Record<string, unknown>).require + typeof (globalThis as Record<string, unknown>).process)).toBe('undefinedundefined')
  // A page may copy text. Whether it may know the place of the computer or show notices of its own is answered with no, also when it only asks.
  const may = (name: string) => page.evaluate(async (n) => (await navigator.permissions.query({ name: n as PermissionName })).state, name)
  expect([await may('clipboard-write'), await may('geolocation'), await may('notifications')]).toEqual(['granted', 'denied', 'denied'])
  // A second window with a page of the program is as closed to the computer as the first.
  const [more] = await Promise.all([app.waitForEvent('window'), page.evaluate(() => { window.open('/') })])
  await more.waitForLoadState()
  expect(more.url()).toContain(`127.0.0.1:${product.port}`)
  expect(await more.evaluate(() => typeof (globalThis as Record<string, unknown>).require + typeof (globalThis as Record<string, unknown>).process)).toBe('undefinedundefined')
  await quit(app)
  await noneLeft()
})

test('a second double-click brings the open window to the front and ends at once', async () => {
  const data = dataFolder()
  const { app } = await start(data)
  await pages(app)
  // The pages are loaded a moment before the window comes onto the screen.
  await expect.poll(() => windowShown(app)).toBe(true)
  await minimizeWindow(app)
  await expect.poll(() => windowShown(app)).toBe(false)
  const begin = Date.now()
  expect(runPlain(data).status).toBe(0)
  expect(Date.now() - begin).toBeLessThan(8000)
  await expect.poll(() => windowShown(app)).toBe(true)
  expect(messages(data)).toEqual([])
  await quit(app)
  await noneLeft()
})

test('a second start says so when the open copy does not answer, and harms nothing', async () => {
  test.setTimeout(400_000)
  const data = dataFolder()
  const { app } = await start(data)
  await thing.save(await pages(app), 'in the copy that hangs')
  // The open copy is busy with something that takes a minute and a half, and hears nothing meanwhile.
  await app.evaluate(() => { setTimeout(() => { for (const end = Date.now() + 90_000; Date.now() < end;) { /* nothing else runs */ } }, 50) })
  const mark = () => { try { return readFileSync(path.join(data, 'running.json'), 'utf8') } catch { return '' } }
  const before = mark()
  const second = startPlain(data)
  try {
    if (!windows) {
      // A Mac brings the open copy to the front and starts no second one. One that is started in another way ends the copy
      // that hangs after about 20 seconds, starts itself anew and takes its place, with everything that was saved.
      await ended(app)
      // The hanging copy leaves its server and database behind for a moment. The second copy ends that server and starts its own, which has another mark.
      const now = async () => ({ told: messages(data).map((one) => one.message), ownServer: mark() !== before, answers: await fetch(`http://127.0.0.1:${product.port}/api/health`).then((r) => r.ok, () => false) })
      await expect.poll(now, { timeout: 200_000 }).toEqual({ told: [], ownServer: true, answers: true })
      expect(runPlain(data, ['--quit']).status).toBe(0)
      await noneLeft()
      stoppedCleanly(data)
      const { app: again } = await start(data)
      expect(await thing.isThere(await pages(again), 'in the copy that hangs')).toBe(true)
      await quit(again)
      await noneLeft()
      return
    }
    await expect.poll(() => messages(data).map((one) => one.message), { timeout: 85_000 }).toEqual([`${product.title} is already open, but it does not answer`])
    // The message is a box on the screen that waits for the person.
    await expect.poll(() => powershell(`(Get-Process -Id ${second.pid}).MainWindowTitle`).trim(), { timeout: 30_000 }).toBe(product.title)
    expect(second.exitCode).toBeNull()
  } finally {
    endPlain(second)
  }
  // The first copy goes on afterwards, with its data.
  expect(await thing.isThere(await pages(app), 'in the copy that hangs')).toBe(true)
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
})

test('closing the window ends the program and stops the database in the clean way', async () => {
  const data = dataFolder()
  const { app } = await start(data)
  await thing.save(await pages(app), 'before closing')
  await closeWindow(app)
  await ended(app)
  await noneLeft()
  stoppedCleanly(data)
  expect(messages(data)).toEqual([])
})

test('the installer\'s "quit", which asks again every second, waits for the clean stop of the database', async () => {
  const data = dataFolder()
  // The stand-in server takes five seconds to stop, as a real server does that saves running work first.
  const { app } = await start(data, { env: { STUB_SLOW_STOP: '5000' } })
  await thing.save(await pages(app), 'before the quit')
  const begin = Date.now()
  // The installer closes the open program this way, and the call comes back only when the program is gone.
  expect(runPlain(data, ['--quit']).status).toBe(0)
  if (thing.standIn) expect(Date.now() - begin).toBeGreaterThan(5000)
  await noneLeft(5000)
  stoppedCleanly(data)
  // The next start has nothing to repair.
  const again = await start(data)
  expect(await thing.isThere(await pages(again.app), 'before the quit')).toBe(true)
  expect(databaseLog(data)).not.toMatch(/was interrupted|not properly shut down/)
  await quit(again.app)
  await noneLeft()
})

test('Windows asks whether the session may end: the program says "not yet" and closes in the clean way', async () => {
  test.skip(!windows, 'only Windows asks its programs this way')
  const data = dataFolder()
  const { app } = await start(data, { env: { STUB_SLOW_STOP: '3000' } })
  await thing.save(await pages(app), 'before signing out')
  // What Windows sends to each window when the person signs out, restarts or switches off.
  const asked = sessionMessage(await windowHandle(app), 0x11, 0)
  expect(asked).toEqual({ taken: true, answer: 0 })
  // Windows waits only for a program with a window on the screen, so the window stays there while the database stops.
  const shown = await windowShown(app).catch(() => null)
  if (thing.standIn) expect(shown).toBe(true)
  else expect(shown).not.toBe(false)
  await ended(app)
  await noneLeft(5000)
  stoppedCleanly(data)
})

test('Windows asks a program that is only an icon whether the session may end: it does not object, and stops its database when the session ends', async () => {
  test.skip(!windows || !product.staysWhileBusy || !thing.loading, 'only Windows asks this way, and only a program that loads data stays as an icon')
  const data = dataFolder()
  const { app } = await start(data, { env: { STUB_SLOW_STOP: '60000' } })
  await thing.loading!(await pages(app), true)
  const handle = await windowHandle(app)
  await closeWindow(app)
  await expect.poll(() => lastMessage(data)).toBe(`${product.title} goes on loading data`)
  expect(await windowShown(app)).toBe(false)
  // A program without a window on the screen that said "not yet" would be ended on the spot, in the middle of its work. It says nothing.
  expect(sessionMessage(handle, 0x11, 0)).toEqual({ taken: true, answer: 1 })
  await pause(3000)
  expect(alive(app)).toBe(true)
  expect(existsSync(path.join(data, 'database', 'postmaster.pid'))).toBe(true)
  // "The session ends now."
  const begin = Date.now()
  sessionMessage(handle, 0x16, 1)
  await ended(app)
  console.log(`Stopped as an icon after the session's end in ${seconds(begin)} s`)
  await noneLeft(5000)
  stoppedCleanly(data)
  expect(messages(data)).toHaveLength(1)
})

test('Windows ends the session without waiting: the database is stopped in the clean way within seconds, and nothing stays behind', async () => {
  test.skip(!windows, 'only Windows tells its programs this way')
  const data = dataFolder()
  let { app } = await start(data, { env: { STUB_SLOW_STOP: '60000' } })
  await thing.save(await pages(app), 'before switching off')
  const handle = await windowHandle(app), begin = Date.now()
  // "The session ends now." Windows gives a program about five seconds after this.
  sessionMessage(handle, 0x16, 1)
  await ended(app)
  console.log(`Stopped after the session's end in ${seconds(begin)} s`)
  await noneLeft(5000)
  stoppedCleanly(data)
  ;({ app } = await start(data))
  expect(await thing.isThere(await pages(app), 'before switching off')).toBe(true)
  expect(databaseLog(data)).not.toMatch(/was interrupted|not properly shut down/)
  await quit(app)
  await noneLeft()
})

test('a data folder named at the start is used whatever signs its name has, and one that can\'t be used is told, never replaced by another', async () => {
  test.skip(!windows, 'the folder names and the drive of this test are those of Windows')
  const odd = path.join(dataFolder(), "A&B %TEMP% (1) 'x' ^! #;=,")
  startPlain(odd)
  await expect.poll(async () => { try { return (await fetch(`http://127.0.0.1:${product.port}/api/health`)).ok } catch { return false } }, { timeout: 200_000 }).toBe(true)
  expect(existsSync(path.join(odd, 'database', 'postmaster.pid'))).toBe(true)
  expect(runPlain(odd, ['--quit']).status).toBe(0)
  await noneLeft()
  stoppedCleanly(odd)

  // A file stands where the folder should be: nothing can be written there, as on a drive that is not connected.
  const file = path.join(dataFolder(), 'no folder')
  writeFileSync(file, 'a file')
  const usual = path.join(process.env.APPDATA!, product.title, 'database', 'postmaster.pid')
  await refuses(file, usual)
  expect(readFileSync(file, 'utf8')).toBe('a file')

  // The folder is there, but nothing may be written in it.
  const locked = dataFolder()
  execFileSync('icacls', [locked, '/deny', '*S-1-1-0:(OI)(CI)(WD,AD)'])
  // Not one file. (Started from an administrator's command line that hands on its privileges, Chromium can still make empty folders for its caches.)
  const there = () => readdirSync(locked, { recursive: true, withFileTypes: true })
  try {
    await refuses(locked, usual)
    expect(there().filter((entry) => !entry.isDirectory() || !/^(\w*Cache|\w*CacheRuns|[A-Z\d]{32})$/.test(entry.name)).map((entry) => entry.name)).toEqual([])
  } finally { execFileSync('icacls', [locked, '/remove:d', '*S-1-1-0']) }
})

/** The program says that it can't open this folder, and starts nothing. */
async function refuses(folder: string, usual: string) {
  const program = startPlain(folder, [], 'pipe')
  let said = ''
  program.stderr!.on('data', (part: Buffer) => { said += part.toString() })
  try {
    await expect.poll(() => said, { timeout: 60_000 }).toContain(`${product.title} can't open its data folder\n"${folder}" is not there, or nothing may be written there.`)
    await expect.poll(() => powershell(`(Get-Process -Id ${program.pid}).MainWindowTitle`).trim(), { timeout: 30_000 }).toBe(product.title)
    await pause(3000)
    // No database and no server were started, here or in the usual place.
    expect(processes().filter((p) => /[\\/](postgres|node)(\.exe)?$/.test(p))).toEqual([])
    expect(existsSync(usual)).toBe(false)
  } finally {
    endPlain(program)
  }
  await noneLeft()
}

for (const kind of ['another program', 'another copy of this program'] as const) {
  test(`says in plain words that the address is taken by ${kind}`, async () => {
    const other = createServer((request, answer) => {
      if (kind !== 'another program' && request.url === '/api/health') answer.setHeader('content-type', 'application/json').end(JSON.stringify({ ok: true, app: product.name, version: '1.0.0', busy: false }))
      else answer.end('another program')
    })
    await listen(other, product.port)
    const data = dataFolder()
    const said = [{
      message: `${product.title} could not start`,
      detail: kind === 'another program'
        ? `The program "node" uses the address that ${product.title} needs (port ${product.port}). Close that program, then start ${product.title} again.`
        : `Another copy of ${product.title} already runs on this computer, or a connection to your own server is open. Close it, then start ${product.title} again. If you see no window of it, restart the computer.`,
    }]
    if (kind === 'another program') {
      // The person clicks Close, and the program ends.
      try {
        const { app } = await start(data)
        await ended(app)
      } finally {
        await close(other)
      }
      expect(messages(data)).toEqual(said)
    } else {
      // This message comes within a moment of the start, before a test could answer it. So the program is started as by a
      // double-click: the message is really on the screen, and nobody clicks it.
      const program = startPlain(data)
      try {
        await expect.poll(() => messages(data), { timeout: 120_000 }).toEqual(said)
        expect(processes().filter((p) => /[\\/](postgres|node)(\.exe)?$/.test(p))).toEqual([])
      } finally {
        endPlain(program)
        await close(other)
      }
    }
    await noneLeft()
    // No database was made for nothing.
    expect(existsSync(path.join(data, 'database'))).toBe(false)
  })
}

test('a quit in the first moment of a start leaves nothing behind, also not what a crashed copy had left', async () => {
  const data = dataFolder()
  const { app } = await start(data)
  await thing.save(await pages(app), 'before the crash')
  process.kill(await app.evaluate(() => process.pid), 'SIGKILL')
  await ended(app)
  const left = processes().map(numberOf)
  expect(left.length).toBeGreaterThan(1)
  const program = startPlain(data)
  const gone = new Promise<void>((resolve) => { program.once('exit', () => resolve()) })
  // As soon as its splash is there (a program of its own draws it), the quit comes.
  await expect.poll(() => processes().filter((p) => !left.includes(numberOf(p))).length, { intervals: [100], timeout: 30_000 }).toBeGreaterThan(2)
  expect(runPlain(data, ['--quit']).status).toBe(0)
  await gone
  await noneLeft()
  stoppedCleanly(data)
})

for (const what of ['only the window program', 'everything'] as const) {
  test(`starts normally after a crash of ${what}`, async () => {
    const data = dataFolder()
    let { app } = await start(data)
    let page = await pages(app)
    await thing.save(page, 'before the crash')
    const main = await app.evaluate(() => process.pid)
    if (what === 'everything') {
      endAll()
      await noneLeft()
      expect(existsSync(path.join(data, 'database/postmaster.pid'))).toBe(true)
    } else {
      process.kill(main, 'SIGKILL')
      await ended(app)
      // The server and the database of the crashed copy still run.
      expect(processes().some((p) => /postgres(\.exe)?$/.test(p))).toBe(true)
    }
    ;({ app } = await start(data))
    page = await pages(app)
    expect(await thing.isThere(page, 'before the crash')).toBe(true)
    expect(messages(data)).toEqual([])
    // One database and one server, not two.
    expect(processes().filter((p) => /[\\/]node(\.exe)?$/.test(p))).toHaveLength(1)
    await quit(app)
    await noneLeft()
    stoppedCleanly(data)
  })
}

test('an old mark of the database that now names another running program harms neither that program nor the start', async () => {
  const data = dataFolder()
  let { app } = await start(data)
  await thing.save(await pages(app), 'kept')
  endAll()
  await noneLeft()
  // After the power cut the computer gave the database's old process number to a program of somebody else.
  const stranger = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  const mark = path.join(data, 'database', 'postmaster.pid')
  writeFileSync(mark, readFileSync(mark, 'utf8').replace(/^\d+/, String(stranger.pid)))
  try {
    ;({ app } = await start(data))
    expect(await thing.isThere(await pages(app), 'kept')).toBe(true)
    await quit(app)
    await noneLeft()
    stoppedCleanly(data)
    expect([stranger.exitCode, stranger.signalCode]).toEqual([null, null])
  } finally {
    stranger.kill()
  }
})

test('a database that does not start any more is put aside, never deleted', async () => {
  const data = dataFolder()
  let { app } = await start(data)
  await thing.save(await pages(app), 'in the damaged database')
  await quit(app)
  await noneLeft()
  const along = product.withDatabase.filter((name) => existsSync(path.join(data, 'data', name)))
  // The one file without which no PostgreSQL starts is lost.
  rmSync(path.join(data, 'database', 'global', 'pg_control'))
  ;({ app } = await start(data, { answer: { [could]: EMPTY } }))
  const page = await pages(app)
  expect(await thing.isThere(page, 'in the damaged database')).toBe(false)
  const said = messages(data)
  expect(said.map((one) => one.message)).toEqual([could, 'The database was put aside'])
  expect(said[0]!.detail).toMatch(/^The database did not start\. /)
  expect(said[0]!.detail!.endsWith(`\n\nIf it does not start any more: ${[emptyAdvice, ...(product.backup === 'command' ? [restoreAdvice] : [])].join('\n\n')}`)).toBe(true)
  // A newer version would not repair a database that does not start, so the download page is not among the answers.
  expect(answersOffered(data, could)).toEqual(['Close', EMPTY, ...(product.backup === 'command' ? [RESTORE] : [])])
  const aside = readdirSync(data).filter((name) => name.startsWith('database-damaged-'))
  expect(aside).toHaveLength(1)
  expect(said[1]!.detail).toBe(`Nothing was deleted: it is in the folder\n${path.join(data, aside[0]!)}\n\nRestore your last backup now: File, Restore.`)
  expect(existsSync(path.join(data, aside[0]!, 'database', 'PG_VERSION'))).toBe(true)
  expect(existsSync(path.join(data, aside[0]!, 'database-password'))).toBe(true)
  // The key of the encrypted fields and the attached files went with it.
  for (const name of along) expect(existsSync(path.join(data, aside[0]!, 'data', name)), name).toBe(true)
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
})

test('data that a newer version used last is not opened by an older one', async () => {
  const data = dataFolder()
  writeFileSync(path.join(data, 'version.json'), JSON.stringify({ version: '99.0.0' }))
  // Started as by a double-click: the message is really on the screen, and nobody clicks it.
  const program = startPlain(data)
  try {
    await expect.poll(() => messages(data), { timeout: 60_000 }).toHaveLength(1)
    const [said] = messages(data)
    expect(said!.message).toBe(`This is an older version of ${product.title}`)
    expect(said!.detail).toMatch(/^Your data was last used with version 99\.0\.0\. This is version \d+\.\d+\.\d+, which may not read it correctly, so it does not start\. Install the newest version\.$/)
    expect(existsSync(path.join(data, 'database'))).toBe(false)
    expect(processes().filter((p) => /[\\/](postgres|node)(\.exe)?$/.test(p))).toEqual([])
  } finally {
    endPlain(program)
  }
  await noneLeft()
})

test('settings on the computer that are meant for another database or another Node.js do not reach the program', async () => {
  const data = dataFolder()
  const { app } = await start(data, { env: {
    PGPORT: '1', PGHOST: 'other.invalid', PGUSER: 'somebody', PGPASSWORD: 'wrong', PGDATABASE: 'other', PGDATA: path.join(data, 'nowhere'), PGOPTIONS: '-c nonsense=1',
    NODE_EXTRA_CA_CERTS: path.join(data, 'none.pem'), NODE_TLS_REJECT_UNAUTHORIZED: '0', NODE_PATH: data, npm_config_registry: 'http://other.invalid',
    // A settings file for the encryption library, which could make the server and the database load code of somebody else.
    OPENSSL_CONF: path.join(data, 'none.cnf'), OPENSSL_MODULES: data, SSL_CERT_FILE: path.join(data, 'none.pem'), SSL_CERT_DIR: data,
  } })
  const page = await pages(app)
  await thing.save(page, 'saved all the same')
  expect(await thing.isThere(page, 'saved all the same')).toBe(true)
  // The server's Node.js also trusts the certificates the computer trusts.
  if (thing.standIn) expect((await thing.standIn.environment(page)).sort()).toEqual(['--use-system-ca', 'NODE_ENV'])
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
})

test('stays as a small icon while data loads, says so once, and ends by itself afterwards', async () => {
  test.skip(!product.staysWhileBusy || !thing.loading, 'this program stops with its window')
  const data = dataFolder()
  const { app } = await start(data)
  const page = await pages(app)
  await thing.loading!(page, true)
  // Closed right after the load began: the program asks its server at this moment.
  await closeWindow(app)
  await expect.poll(() => messages(data)).toHaveLength(1)
  const [said] = messages(data)
  expect(said!.message).toBe(`${product.title} goes on loading data`)
  expect(said!.detail).toBe(`Its window is closed, and it works on as a small icon ${windows ? 'beside the clock. Windows may hide it: then click the small arrow there' : 'in the menu bar at the top of the screen'}. Click the icon to open the window again or to quit. ${product.title} ends by itself when the work is done.`)
  expect(await windowShown(app)).toBe(false)
  expect(app.process().exitCode).toBeNull()
  // A double-click on the program opens the window again. Closing it once more says nothing new.
  expect(runPlain(data).status).toBe(0)
  await expect.poll(() => windowShown(app)).toBe(true)
  await closeWindow(app)
  await expect.poll(() => windowShown(app)).toBe(false)
  await new Promise((resolve) => setTimeout(resolve, 8000))
  expect(app.process().exitCode).toBeNull()
  expect(messages(data)).toHaveLength(1)
  await thing.loading!(page, false)
  await ended(app)
  await noneLeft()
  stoppedCleanly(data)
})

test('"Quit now" in the message about the icon ends the program although data loads', async () => {
  test.skip(!product.staysWhileBusy || !thing.loading, 'this program stops with its window')
  const data = dataFolder()
  const { app } = await start(data, { answer: 1 })
  await thing.loading!(await pages(app), true)
  await closeWindow(app)
  await ended(app)
  expect(lastMessage(data)).toBe(`${product.title} goes on loading data`)
  await noneLeft()
  stoppedCleanly(data)
})

test('what the tests enter under a made-up name is heard only by the made-up place on this computer, and by no other computer', async () => {
  const outside = thing.outside
  test.skip(!outside?.madeUp || !thing.loading, 'only for a program that asks another computer by itself, and only when the tests have made that place up')
  const data = dataFolder()
  const { app } = await start(data)
  const page = await pages(app)
  const before = outside!.asked().length
  // The first start under the made-up name, then the load goes on. Its question waits at the made-up place, which never answers.
  await thing.loading!(page, true)
  await expect.poll(() => outside!.asked().length, { timeout: 60_000 }).toBeGreaterThan(before + 1)
  // The made-up place heard the made-up name and no other.
  expect([...new Set(outside!.asked().map((one) => one.who))]).toEqual([outside!.who])
  // The waiting question is among the connections of the program: the proof that one to another computer would be seen too. There is none.
  const held = connections()
  expect(held.filter((one) => onThisComputer(one) && one.endsWith(` ${outside!.port()}`))).not.toEqual([])
  expect(held.filter((one) => !onThisComputer(one))).toEqual([])
  await thing.loading!(page, false)
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
})

test('makes a PDF with its own window program, and a printed page reaches nothing', async () => {
  test.skip(!thing.pdf, 'this program prints nothing')
  const data = dataFolder()
  const { app } = await start(data)
  const page = await pages(app)
  const marks = path.join(data, 'data', 'leak')
  // A request that reaches the stand-in server leaves a mark. This one shows that a mark would be seen.
  if (thing.standIn) { await thing.standIn.reach(page, 'control'); expect(readFileSync(marks, 'utf8')).toBe('?control\n') }
  const pdf = await thing.pdf!(page)
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  expect(pdf.length).toBeGreaterThan(3000)
  // Two at the same time come one after the other.
  for (const one of await Promise.all([thing.pdf!(page), thing.pdf!(page)])) expect(one.subarray(0, 5).toString()).toBe('%PDF-')
  if (thing.standIn) {
    // The stand-in's page is Letter, landscape, and tries every way out: a style, pictures, a frame, scripts, a new window, another page.
    expect(pdf.toString('latin1')).toMatch(/\/MediaBox\s*\[\s*0 0 792 612\s*\]/)
    expect(readFileSync(marks, 'utf8')).toBe('?control\n')
  }
  // No window is left from printing.
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
  await quit(app)
  await noneLeft()
})

test('the window program asks nothing outside this computer', async () => {
  // Everything the window program asks outside would go through this proxy, which only writes it down.
  const seen: string[] = []
  const proxy = createServer((request, answer) => { seen.push(`${request.method} ${request.url}`); answer.writeHead(502).end() })
  proxy.on('connect', (request, socket) => { seen.push(`CONNECT ${request.url}`); socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n') })
  const port = await listen(proxy, 0)
  const data = dataFolder()
  try {
    const { app } = await start(data, { args: [`--proxy-server=http://127.0.0.1:${port}`] })
    const page = await pages(app)
    await thing.save(page, 'something')
    if (thing.pdf) await thing.pdf(page)
    await new Promise((resolve) => setTimeout(resolve, 20_000))
    expect(seen).toEqual([])
    // The proof that the proxy would have seen it.
    await app.evaluate(({ net }) => net.fetch('http://control.invalid/').then(() => {}, () => {}))
    expect(seen).toEqual(['GET http://control.invalid/'])
    await quit(app)
  } finally {
    await close(proxy)
  }
  await noneLeft()
})

test('backs up and restores, and refuses a file that is no backup', async () => {
  const data = dataFolder(), other = dataFolder(), fresh = dataFolder()
  const { app } = await start(data)
  await thing.save(await pages(app), 'in the backup')
  const file = path.join(other, `${product.name}-backup.zip`), wrong = path.join(other, 'wrong.zip')
  writeFileSync(wrong, 'no zip')
  await saveTo(app, file)
  await menu(app, 'Back up')
  await expect.poll(() => lastMessage(data), { timeout: 240_000 }).toBe('The backup is ready')
  // The message says what the file holds, and where it can be restored.
  expect(messages(data).at(-1)!.detail).toBe(`${file}\n\n${product.backupHolds}${product.backup === 'command' ? ' It can be restored on Windows, on a Mac and on a server. Whoever has this file can read everything in it, so keep' : ' Keep'} it in a safe place.`)
  const size = statSync(file).size
  expect(size).toBeGreaterThan(5)

  await thing.save(await pages(app), 'after the backup')
  // A second backup under the same name replaces the first, and leaves no half file.
  await menu(app, 'Back up')
  await expect.poll(() => messages(data).filter((one) => one.message === 'The backup is ready').length, { timeout: 240_000 }).toBe(2)
  expect(readdirSync(other).sort()).toEqual([path.basename(file), 'wrong.zip'])
  await thing.save(await pages(app), 'after both backups')

  await choose(app, wrong)
  await menu(app, 'Restore')
  await expect.poll(() => lastMessage(data), { timeout: 60_000 }).toMatch(/^(This backup can't be restored|The backup could not be restored)$/)
  if (product.backup === 'command') expect(messages(data).at(-1)!.detail).toBe(`This file is not a backup of ${product.title}.`)
  else expect(messages(data).at(-1)!.detail).toMatch(/\n\nYour data is as it was before\.$/)
  expect(await thing.isThere(await pages(app), 'after both backups')).toBe(true)

  await choose(app, file)
  await menu(app, 'Restore')
  await expect.poll(() => lastMessage(data), { timeout: 240_000 }).toBe('The backup is restored')
  // The question before it warns about files of other people.
  expect(messages(data).at(-2)).toEqual(replaceQuestion)
  const page = await pages(app)
  expect(await thing.isThere(page, 'in the backup')).toBe(true)
  expect(await thing.isThere(page, 'after the backup')).toBe(true)
  expect(await thing.isThere(page, 'after both backups')).toBe(false)
  expect(readdirSync(data).filter((name) => /restor/.test(name))).toEqual([])
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)

  // The backup works in a new, empty installation too.
  const again = await start(fresh)
  const opened = await pages(again.app)
  // A program that asks something at its very first start wants that answered before anything else, also before a restore.
  await thing.firstStart?.(opened)
  await choose(again.app, file)
  await menu(again.app, 'Restore')
  await expect.poll(() => lastMessage(fresh), { timeout: 240_000 }).toBe('The backup is restored')
  expect(await thing.isThere(await pages(again.app), 'in the backup')).toBe(true)
  await quit(again.app)
  await noneLeft()
  stoppedCleanly(fresh)
})

test('a backup of an earlier version, a copy of the whole database, still opens', async () => {
  test.skip(product.backup !== 'command', 'the backups of this program have always been made by its server')
  const data = dataFolder(), other = dataFolder()
  let { app } = await start(data)
  await thing.save(await pages(app), 'in the old backup')
  await quit(app)
  await noneLeft()
  const file = path.join(other, 'old backup.zip')
  await makeOldBackup({ folder: data }, file, product.name, '1.0.0')
  ;({ app } = await start(data))
  await thing.save(await pages(app), 'after the old backup')
  await choose(app, file)
  await menu(app, 'Restore')
  await expect.poll(() => lastMessage(data), { timeout: 240_000 }).toBe('The backup is restored')
  const page = await pages(app)
  expect(await thing.isThere(page, 'in the old backup')).toBe(true)
  expect(await thing.isThere(page, 'after the old backup')).toBe(false)
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
})

test('a backup that was changed is refused with the reason, the data stays, and nothing is left lying around', async () => {
  test.skip(product.backup !== 'command', 'the server of this program checks its own backups')
  const data = dataFolder(), other = dataFolder()
  const { app } = await start(data)
  await thing.save(await pages(app), 'my own data')
  const file = path.join(other, 'backup.zip')
  await saveTo(app, file)
  await menu(app, 'Back up')
  await expect.poll(() => lastMessage(data), { timeout: 240_000 }).toBe('The backup is ready')
  // One letter in the middle of the longest table is another one now. Between two tables the ZIP repeats what its list says, and nobody reads that.
  const bytes = readFileSync(file), starts: number[] = []
  for (let at = bytes.indexOf('PK\x03\x04'); at >= 0; at = bytes.indexOf('PK\x03\x04', at + 4)) starts.push(at)
  const tables = starts.map((from, i) => ({ from, to: starts[i + 1] ?? from })).filter(({ from }) => bytes.toString('latin1', from + 30, from + 37) === 'tables/')
  const longest = tables.reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a))
  expect(longest.to - longest.from).toBeGreaterThan(300)
  bytes[Math.floor((longest.from + longest.to) / 2)]! ^= 0xff
  writeFileSync(file, bytes)
  await choose(app, file)
  await menu(app, 'Restore')
  await expect.poll(() => lastMessage(data), { timeout: 240_000 }).toBe('The backup could not be restored')
  expect(messages(data).at(-1)!.detail).toMatch(/damaged.*\n\nYour data is as it was before\.$/s)
  expect(await thing.isThere(await pages(app), 'my own data')).toBe(true)
  expect(readdirSync(data).filter((name) => /restor/.test(name))).toEqual([])
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
})

test('a restore that fails after the old data was moved away brings the old data back', async () => {
  test.skip(product.backup !== 'command', 'this program restores through its server, which keeps the old data itself')
  const data = dataFolder(), other = dataFolder()
  const { app } = await start(data)
  await thing.save(await pages(app), 'my own data')
  // A file with the right note about itself, but with a database that can't start.
  const bad = path.join(other, 'bad.zip'), zip = new yazl.ZipFile()
  zip.addBuffer(Buffer.from(JSON.stringify({ app: product.name, format: 1, version: '0.0.1', madeAt: new Date().toISOString(), system: `${process.platform}-${process.arch}` })), 'backup.json')
  zip.addBuffer(Buffer.from('16\n'), 'database/PG_VERSION')
  zip.addBuffer(Buffer.from('a password'), 'database-password')
  zip.end()
  await pipeline(zip.outputStream, createWriteStream(bad))
  await choose(app, bad)
  await menu(app, 'Restore')
  await expect.poll(() => lastMessage(data), { timeout: 240_000 }).toBe('The backup could not be restored')
  expect(messages(data).at(-1)!.detail).toMatch(/^The database did not start\. .*\n\nYour data is as it was before\.$/s)
  expect(await thing.isThere(await pages(app), 'my own data')).toBe(true)
  expect(readdirSync(data).filter((name) => /restor/.test(name))).toEqual([])
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
})

test('a window with typing that is not saved asks before it closes: "Keep typing" keeps window, typing and program, "Close without saving" ends in the clean way', async () => {
  const data = dataFolder()
  // Every box gets its first answer: here "Keep typing".
  let { app } = await start(data)
  const page = await pages(app)
  await thing.save(page, 'saved before')
  await expect.poll(() => windowShown(app)).toBe(true)
  await thing.type(page, 'typed and not saved')
  // The X of the window.
  await closeWindow(app)
  await expect.poll(() => messages(data), { timeout: 30_000 }).toEqual([unsavedQuestion])
  expect(answersOffered(data, unsavedQuestion.message)).toEqual(['Keep typing', 'Close without saving'])
  // Longer than a page has time to agree: this page has answered, so nobody says that it hangs.
  await pause(12_000)
  expect(messages(data)).toEqual([unsavedQuestion])
  expect(alive(app)).toBe(true)
  expect(await windowShown(app)).toBe(true)
  expect(await thing.typed(page, 'typed and not saved')).toBe(true)
  // Quit in the File menu asks the same, and nothing is stopped before the answer.
  await app.evaluate(({ app: a }) => { setTimeout(() => a.quit(), 10) })
  await expect.poll(() => messages(data)).toEqual([unsavedQuestion, unsavedQuestion])
  await pause(3000)
  expect(alive(app)).toBe(true)
  expect(await windowShown(app)).toBe(true)
  expect(await thing.typed(page, 'typed and not saved')).toBe(true)
  expect(processes().some((p) => /postgres(\.exe)?$/.test(p))).toBe(true)

  // Now the other answer.
  await answerWith(app, { [unsavedQuestion.message]: 'Close without saving' })
  await closeWindow(app)
  await ended(app)
  await noneLeft()
  stoppedCleanly(data)
  expect(messages(data)).toEqual([unsavedQuestion, unsavedQuestion, unsavedQuestion])
  ;({ app } = await start(data))
  expect(await thing.isThere(await pages(app), 'saved before')).toBe(true)
  await quit(app)
  await noneLeft()
})

test('the question about typing holds nothing up: a second X asks nothing more, and the installer\'s "quit" ends the program although nobody answers', async () => {
  const data = dataFolder()
  const { app } = await start(data)
  const page = await pages(app)
  await thing.save(page, 'saved before')
  await thing.type(page, 'typed and not saved')
  await answerNothing(app)
  await closeWindow(app)
  await closeWindow(app)
  await expect.poll(() => messages(data), { timeout: 30_000 }).toEqual([unsavedQuestion])
  await closeWindow(app)
  await pause(3000)
  expect(messages(data)).toEqual([unsavedQuestion])
  expect(alive(app)).toBe(true)
  expect(runPlain(data, ['--quit']).status).toBe(0)
  await noneLeft(5000)
  stoppedCleanly(data)
})

test('Reload and a second window ask about typing too, and do what was answered once', async () => {
  const data = dataFolder()
  const { app } = await start(data)
  const page = await pages(app)
  await thing.save(page, 'saved before')
  await thing.type(page, 'typed and not saved')
  const leave = { message: 'Leave this page without saving?', detail: unsavedQuestion.detail }
  // Every box gets its first answer: here "Keep typing".
  await menu(app, 'Reload')
  await expect.poll(() => messages(data)).toEqual([leave])
  await pause(2000)
  expect(await thing.typed(page, 'typed and not saved')).toBe(true)
  await answerWith(app, { [leave.message]: 'Leave without saving' })
  await menu(app, 'Reload')
  await expect.poll(() => thing.typed(page, 'typed and not saved')).toBe(false)
  await pause(2000)
  expect(messages(data)).toEqual([leave, leave])

  // The X of the main window, while a second one holds typing.
  const second = app.waitForEvent('window')
  await page.evaluate(() => { window.open('/') })
  const other = await second
  await other.waitForLoadState()
  await thing.type(other, 'typed in the second window')
  const closeMain = async () => { const main = await app.browserWindow(page); await main.evaluate((one: Electron.BrowserWindow) => { one.close() }) }
  await answerWith(app, { [unsavedQuestion.message]: 'Keep typing' })
  await closeMain()
  await expect.poll(() => messages(data), { timeout: 30_000 }).toEqual([leave, leave, unsavedQuestion])
  await pause(3000)
  expect(alive(app)).toBe(true)
  expect(await windowShown(app)).toBe(true)
  expect(await thing.typed(other, 'typed in the second window')).toBe(true)
  await answerWith(app, { [unsavedQuestion.message]: 'Close without saving' })
  await closeMain()
  await ended(app)
  await noneLeft()
  stoppedCleanly(data)
  expect(messages(data)).toEqual([leave, leave, unsavedQuestion, unsavedQuestion])
})

test('a page that hangs does not hold the program for ever: the person may wait or close it', async () => {
  const data = dataFolder()
  const { app } = await start(data)
  const page = await pages(app)
  await thing.save(page, 'before the page hung')
  await thing.type(page, 'typed and not saved')
  const hangs = { message: 'This page does not answer', detail: 'It may only be busy: then wait. If you close it now, what you typed and did not save yet is lost.' }
  await page.evaluate(() => { setTimeout(() => { for (;;); }, 0) })
  await pause(500)
  // Every box gets its first answer: here "Wait".
  await app.evaluate(({ app: a }) => { setTimeout(() => a.quit(), 10) })
  await expect.poll(() => messages(data), { timeout: 30_000 }).toEqual([hangs])
  expect(answersOffered(data, hangs.message)).toEqual(['Wait', 'Close without saving'])
  await pause(3000)
  expect(alive(app)).toBe(true)
  expect(await windowShown(app)).toBe(true)
  await answerWith(app, { [hangs.message]: 'Close without saving' })
  await closeWindow(app)
  await ended(app)
  await noneLeft()
  stoppedCleanly(data)
  expect(messages(data)).toEqual([hangs, hangs])
})

test('a page whose process ends by itself is told and shown again', async () => {
  const data = dataFolder()
  const { app } = await start(data)
  await thing.save(await pages(app), 'before the page stopped')
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((one) => one.isVisible())!.webContents.forcefullyCrashRenderer() })
  // The box gets its first answer: "Show it again".
  await expect.poll(() => messages(data), { timeout: 60_000 }).toEqual([{ message: 'This page stopped unexpectedly', detail: 'What you saved is safe. What you typed and did not save yet is lost.' }])
  expect(answersOffered(data, 'This page stopped unexpectedly')).toEqual(['Show it again', 'Close the window'])
  // Asked inside the page itself: the tests' own hold on it is lost with the process.
  await expect.poll(() => app.evaluate(async ({ BrowserWindow }) => {
    const shown = BrowserWindow.getAllWindows().find((one) => one.isVisible())
    return !!shown && !shown.webContents.isCrashed() && !shown.webContents.isLoading() && await shown.webContents.executeJavaScript('document.body.innerText.trim().length > 0') as boolean
  }), { timeout: 60_000 }).toBe(true)
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
})

test('while the message that the program does not answer is on the screen, the X still ends it, and no program stays behind without a window', async () => {
  const data = dataFolder()
  const { app } = await start(data)
  await thing.save(await pages(app), 'before the silence')
  await answerNothing(app)
  // The server is there but gives no answer to the program's looks.
  await app.evaluate(() => { const real = globalThis.fetch; globalThis.fetch = ((to: string | URL | Request, how?: RequestInit) => String(to instanceof Request ? to.url : to).endsWith('/api/health') ? Promise.reject(new TypeError('fetch failed')) : real(to, how)) as typeof fetch })
  await expect.poll(() => lastMessage(data), { timeout: 180_000 }).toBe(`${product.title} does not answer`)
  await closeWindow(app)
  await ended(app)
  await noneLeft()
  stoppedCleanly(data)
})

test('a second window does not outlive a restore: it would show and save what was there before', async () => {
  const data = dataFolder(), other = dataFolder()
  const { app } = await start(data)
  const page = await pages(app)
  await thing.save(page, 'in the backup')
  const file = path.join(other, `${product.name}-backup.zip`)
  await saveTo(app, file)
  await choose(app, file)
  await menu(app, 'Back up')
  await expect.poll(() => lastMessage(data), { timeout: 240_000 }).toBe('The backup is ready')
  const own = () => app.windows().filter((one) => one.url().startsWith(`http://127.0.0.1:${product.port}/`)).length
  await (await pages(app)).evaluate(() => { window.open('/') })
  await expect.poll(own).toBe(2)
  await menu(app, 'Restore')
  await expect.poll(() => lastMessage(data), { timeout: 240_000 }).toBe('The backup is restored')
  await expect.poll(own).toBe(1)
  await expect.poll(() => windowShown(app)).toBe(true)
  expect(await thing.isThere(await pages(app), 'in the backup')).toBe(true)
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
})

test('a backup and a restore are not held up by typing that is not saved, say before what is lost, and end without a wrong word', async () => {
  const data = dataFolder(), other = dataFolder()
  const { app } = await start(data)
  let page = await pages(app)
  await thing.save(page, 'saved before')
  const file = path.join(other, `${product.name}-backup.zip`)
  await saveTo(app, file)
  await choose(app, file)
  await thing.type(page, 'typed and not saved')
  await menu(app, 'Back up')
  await expect.poll(() => lastMessage(data), { timeout: 240_000 }).toBe('The backup is ready')
  // The backup leaves the pages alone, so nothing is asked before it.
  expect(messages(data)).toHaveLength(1)
  expect(statSync(file).size).toBeGreaterThan(5)
  await expect.poll(() => windowShown(app)).toBe(true)
  expect(alive(app)).toBe(true)
  page = await pages(app)
  expect(await thing.typed(page, 'typed and not saved')).toBe(true)

  await menu(app, 'Restore')
  await expect.poll(() => lastMessage(data), { timeout: 240_000 }).toBe('The backup is restored')
  expect(messages(data).map((one) => one.message)).toEqual(['The backup is ready', replaceQuestion.message, 'The backup is restored'])
  expect(messages(data).at(-2)).toEqual(replaceQuestion)
  await expect.poll(() => windowShown(app)).toBe(true)
  expect(alive(app)).toBe(true)
  page = await pages(app)
  // The pages are shown anew, with what the backup holds.
  expect(await thing.typed(page, 'typed and not saved')).toBe(false)
  expect(await thing.isThere(page, 'saved before')).toBe(true)
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
  expect(messages(data)).toHaveLength(3)
})

test('the window closed while a backup is made goes out of sight, the backup is finished and told, and the program ends then', async () => {
  test.skip(product.backup !== 'server' || !thing.standIn, 'only where the server makes the backup, and only the stand-in server can be told to take its time')
  const data = dataFolder(), other = dataFolder()
  const { app } = await start(data, { env: { STUB_SLOW_BACKUP: '6000' } })
  await thing.save(await pages(app), 'in the slow backup')
  const file = path.join(other, 'slow.zip')
  await saveTo(app, file)
  await menu(app, 'Back up')
  await pause(1500)
  await closeWindow(app)
  await expect.poll(() => windowShown(app)).toBe(false)
  expect(alive(app)).toBe(true)
  expect(existsSync(file)).toBe(false)
  await ended(app)
  await noneLeft()
  stoppedCleanly(data)
  expect(messages(data).map((one) => one.message)).toEqual(['The backup is ready'])
  expect(readdirSync(other)).toEqual(['slow.zip'])
  expect(readFileSync(file, 'utf8')).toContain('in the slow backup')
})

test('after a restore that was cut off in the middle the data from before is back, and the program says so', async () => {
  const data = dataFolder()
  let { app } = await start(data)
  await thing.save(await pages(app), 'from before the restore')
  await quit(app)
  await noneLeft()
  // What a power cut in the middle of a restore leaves: the data from before set aside, and the backup's data not yet in its place.
  mkdirSync(path.join(data, 'before-restore'))
  for (const name of ['database', 'data', 'database-password']) {
    for (let attempt = 1; existsSync(path.join(data, name)); attempt++) {
      try { renameSync(path.join(data, name), path.join(data, 'before-restore', name)) } catch (error) { if (attempt === 20) throw error; await pause(300) }
    }
  }
  ;({ app } = await start(data))
  expect(await thing.isThere(await pages(app), 'from before the restore')).toBe(true)
  await expect.poll(() => messages(data)).toEqual([{ message: 'The restore was cut off', detail: 'Your data is as it was before. If you still want what the backup holds, restore it again: File, Restore.' }])
  expect(existsSync(path.join(data, 'before-restore'))).toBe(false)
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
})

test('a database that dies alone while the window is open is noticed, and "Start again" brings everything back', async () => {
  test.setTimeout(600_000)
  const data = dataFolder()
  // Every box gets its first answer: here "Start again".
  const { app } = await start(data)
  await thing.save(await pages(app), 'before the database died')
  const database = Number(readFileSync(path.join(data, 'database', 'postmaster.pid'), 'utf8').split(/\r?\n/)[0])
  process.kill(database, 'SIGKILL')
  const stopped = `${product.title} stopped unexpectedly`
  await expect.poll(() => lastMessage(data), { timeout: 120_000 }).toBe(stopped)
  expect(messages(data)).toEqual([{ message: stopped, detail: `What you saved is safe. What you typed and did not save yet is lost when it starts again. If this happens often, restore your last backup. (For whoever helps: the logs are in ${path.join(data, 'logs')}.)` }])
  expect(answersOffered(data, stopped)).toEqual(['Start again', 'Quit'])
  // Database and server run again, and the pages show what was saved.
  await expect.poll(async () => { try { return await thing.isThere(await pages(app), 'before the database died') } catch { return false } }, { timeout: 300_000, intervals: [2000] }).toBe(true)
  await expect.poll(() => windowShown(app)).toBe(true)
  expect(messages(data)).toHaveLength(1)
  expect(processes().filter((p) => /[\\/]node(\.exe)?$/.test(p))).toHaveLength(1)
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
})

test('when the server does not start although the database does, the person can go on with an empty database, and nothing is deleted', async () => {
  test.skip(!windows, changesTheProgram)
  const data = dataFolder()
  let { app } = await start(data)
  await thing.save(await pages(app), 'before the server failed')
  await quit(app)
  await noneLeft()
  // Which version used the data is written down before the start, so also when the start fails and the person closes the program then.
  const version = JSON.parse(readFileSync(path.join(data, 'version.json'), 'utf8')) as unknown
  rmSync(path.join(data, 'version.json'))
  serverFails(data, 1, 'Migration 0002 failed')
  ;({ app } = await start(data, { answer: { [could]: 'Close' } }))
  await ended(app)
  await noneLeft()
  expect(JSON.parse(readFileSync(path.join(data, 'version.json'), 'utf8'))).toEqual(version)
  rmSync(path.join(data, 'logs', 'messages.log'))
  serverFails(data, 1, 'Migration 0002 failed')
  ;({ app } = await start(data, { answer: { [could]: EMPTY } }))
  const page = await pages(app)
  expect(await thing.isThere(page, 'before the server failed')).toBe(false)
  const said = messages(data)
  expect(said.map((one) => one.message)).toEqual([could, 'The database was put aside'])
  // No word about a backup that could not be restored from here; the ways on are named, each with its button.
  expect(said[0]!.detail).toBe(`The program's server did not start. Start ${product.title} again. (For whoever helps: the log is ${path.join(data, 'logs', 'server.log')}.)\n\nIf it does not start any more: ${[emptyAdvice, ...(product.backup === 'command' ? [restoreAdvice] : []), newestAdvice].join('\n\n')}`)
  expect(answersOffered(data, could)).toEqual(['Close', EMPTY, ...(product.backup === 'command' ? [RESTORE] : []), NEWEST])
  const aside = readdirSync(data).filter((name) => name.startsWith('database-damaged-'))
  expect(aside).toHaveLength(1)
  expect(existsSync(path.join(data, aside[0]!, 'database', 'PG_VERSION'))).toBe(true)
  expect(version).toEqual({ version: await app.evaluate(({ app: a }) => a.getVersion()) })
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
})

test('when the start with an empty database fails too, the database from before is back in its place', async () => {
  test.skip(!windows, changesTheProgram)
  test.setTimeout(600_000)
  const data = dataFolder()
  let { app } = await start(data)
  await thing.save(await pages(app), 'before both starts failed')
  await quit(app)
  await noneLeft()
  // The first start fails, and so does the one with the empty database. An empty database is not offered a second time.
  serverFails(data, 2, 'Migration 0002 failed')
  ;({ app } = await start(data, { answer: { [could]: [EMPTY, 'Close'] } }))
  await ended(app)
  await noneLeft()
  expect(messages(data).map((one) => one.message)).toEqual([could, could])
  expect(messages(data)[1]!.detail).not.toContain('was put aside')
  expect(answersOffered(data, could)).not.toContain(EMPTY)
  expect(readdirSync(data).filter((name) => /^database-(damaged|new)|^put-aside/.test(name))).toEqual([])
  ;({ app } = await start(data))
  expect(await thing.isThere(await pages(app), 'before both starts failed')).toBe(true)
  expect(messages(data)).toHaveLength(2)
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
})

test('when the server does not start, a program that restores without its server restores a backup right away', async () => {
  test.skip(!windows, changesTheProgram)
  test.skip(product.backup !== 'command', 'this program restores through its server, so the server has to run first')
  const data = dataFolder(), other = dataFolder()
  let { app } = await start(data)
  await thing.save(await pages(app), 'in the backup')
  const file = path.join(other, `${product.name}-backup.zip`)
  await saveTo(app, file)
  await menu(app, 'Back up')
  await expect.poll(() => lastMessage(data), { timeout: 240_000 }).toBe('The backup is ready')
  await thing.save(await pages(app), 'after the backup')
  await quit(app)
  await noneLeft()
  const before = messages(data).length
  serverFails(data, 1, 'Migration 0002 failed')
  ;({ app } = await start(data, { answer: { [could]: RESTORE, [replaceQuestion.message]: 'Restore' } }))
  await choose(app, file)
  const page = await pages(app)
  expect(await thing.isThere(page, 'in the backup')).toBe(true)
  expect(await thing.isThere(page, 'after the backup')).toBe(false)
  await expect.poll(() => messages(data).slice(before)).toEqual([expect.objectContaining({ message: could }), replaceQuestion, { message: 'The backup is restored', detail: '' }])
  expect(readdirSync(data).filter((name) => /restor/.test(name))).toEqual([])
  await quit(app)
  await noneLeft()
  stoppedCleanly(data)
})

for (const [what, line, detail, offered] of [
  ['that the data belongs to a newer version', JSON.stringify({ at: '2026-01-01T00:00:00.000Z', level: 'error', message: 'Could not start', why: `This data was last used by a newer version of ${product.title}. Install that version or a newer one. Nothing was changed.`, error: 'NewerData', where: [] }),
    () => `This data was last used by a newer version of ${product.title}. Install that version or a newer one. Nothing was changed.`, ['Close', NEWEST]],
  ['that the computer does not give it its address', JSON.stringify({ at: '2026-01-01T00:00:00.000Z', level: 'error', message: 'Could not start', error: 'Error', code: 'EACCES', where: ['at Server.setupListenHandle [as _listen2] (node:net:1918:21)'] }),
    (data: string) => `${product.title} can't use the address it needs on this computer (port ${product.port}). Another program uses it, or ${windows ? 'Windows' : 'the computer'} keeps it for something else. Restart the computer, then start ${product.title} again. (For whoever helps: the log is ${path.join(data, 'logs', 'server.log')}.)`, []],
] as const) {
  test(`when the server says ${what}, the person is told that, and not to restore a backup`, async () => {
    test.skip(!windows, changesTheProgram)
    const data = dataFolder(), opened = path.join(data, 'opened.txt')
    let { app } = await start(data)
    await thing.save(await pages(app), 'kept all the same')
    await quit(app)
    await noneLeft()
    serverFails(data, 1, line)
    // The last answer that is offered: the download page where there is one, else "Close".
    ;({ app } = await start(data, { answer: { [could]: offered.at(-1) ?? 'Close' } }))
    await outsideInto(app, opened)
    await ended(app)
    await noneLeft()
    stoppedCleanly(data)
    expect(messages(data)).toEqual([{ message: could, detail: detail(data) }])
    expect(answersOffered(data, could)).toEqual(offered)
    expect(existsSync(opened) ? readFileSync(opened, 'utf8') : '').toBe(offered.length ? `${product.repository}/releases/latest\n` : '')
    // Nothing was put aside or changed: the next start shows what was saved.
    expect(readdirSync(data).filter((name) => name.startsWith('database-damaged-'))).toEqual([])
    ;({ app } = await start(data))
    expect(await thing.isThere(await pages(app), 'kept all the same')).toBe(true)
    await quit(app)
    await noneLeft()
  })
}

test('brings the licence of everything that is inside', () => {
  const names = ['Read me.txt', 'This program.txt', 'Third-party notices.txt', 'Window program packages.txt', 'Electron.txt', 'Chromium.html', 'Node.js.txt', 'PostgreSQL.txt', 'PostgreSQL packages for npm.txt', 'Snowball.txt']
  // Setup and the uninstaller are made with NSIS and its plug-ins, which only the Windows program has.
  if (windows) names.push('Installer (NSIS and its plug-ins).txt')
  // Each program and library of the database that came along has its notice. The parts in lib that PostgreSQL loads are its own.
  const database = path.join(resources, 'runtime', 'postgres')
  const files = [...readdirSync(path.join(database, 'bin')), ...(windows ? [] : readdirSync(path.join(database, 'lib'), { withFileTypes: true }).filter((entry) => !entry.isDirectory()).map((entry) => entry.name))]
  expect(files.length).toBeGreaterThan(8)
  for (const name of files) {
    const notice = noticeFor(name) as string | null
    expect(notice, `the notice for ${name}`).not.toBeNull()
    names.push(notice!)
  }
  const folder = path.join(resources, 'licences')
  for (const name of new Set(names)) expect(statSync(path.join(folder, name)).size, name).toBeGreaterThan(200)
  // And no notice of something that is not inside.
  expect(readdirSync(folder).sort()).toEqual([...new Set(names)].sort())
})

test('the installer leaves no copy of itself behind, and the program has no updater', () => {
  expect(existsSync(path.join(resources, 'app-update.yml'))).toBe(false)
  test.skip(!windows || !installed(), `only for the program as its installer put it there, not for ${programFolder}`)
  expect(existsSync(path.join(process.env.LOCALAPPDATA!, `${product.name}-updater`))).toBe(false)
})
