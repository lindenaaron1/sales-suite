import { expect, test, type ElectronApplication } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { isNewer } from '../src/backup.js'
import { product } from '../src/product.js'
import { closeOutside, endAll, ended, endPlain, lastDatabaseEntry, messages, openOutside, pages, processes, programFile, programFolder, quit, removeDataFolder, start, startPlain, windows } from './program.js'
import { thing } from './thing.js'

// An update as a person does it: the newer Setup file is started while the older version is open and has data.
//   PROGRAM=<folder to install into>\<title>.exe  OLD_SETUP=<older Setup.exe>  NEW_SETUP=<newer Setup.exe>  npx playwright test -c test/playwright.config.ts update
// This test installs and removes the program itself, and it uses the data folder a person's program uses.
const older = process.env.OLD_SETUP, newer = process.env.NEW_SETUP
/** Where the program keeps its data when it is started from the Start menu. */
const home = path.join(process.env.LOCALAPPDATA ?? '', product.title)
/** The part of the person's folder that a firm may copy to a server at each sign-in. No data goes there. Another try may have left a folder of that name. */
const roaming = path.join(process.env.APPDATA ?? '', product.title, 'database')

const noneLeft = () => expect.poll(processes, { timeout: 30_000, message: 'processes of the program still run' }).toEqual([])
/** Runs a Setup file without questions. The folder comes last and without quotation marks, also when its name has a space. */
const install = (setup: string) => expect(spawnSync(setup, ['/S', `/D=${programFolder}`], { windowsVerbatimArguments: true, timeout: 600_000 }).status).toBe(0)
const versionOf = (app: ElectronApplication) => app.evaluate(({ app: a }) => a.getVersion())
const stoppedCleanly = () => {
  expect(existsSync(path.join(home, 'database', 'postmaster.pid')), 'the mark of a running database').toBe(false)
  expect(lastDatabaseEntry(home)).toContain('database system is shut down')
}

test.beforeAll(() => openOutside(thing))
test.afterAll(() => closeOutside(thing))
test.afterEach(() => { endAll() })

test('an update over an older version keeps the data, also while the program is open, and so does a removal', async () => {
  test.skip(!windows || !older || !newer, 'needs OLD_SETUP and NEW_SETUP: an older and a newer Setup file of the same program')
  test.skip(existsSync(home), `this computer already holds data of ${product.title} (${home}); the test would mix with it`)
  test.setTimeout(1_500_000)
  const roamingBefore = existsSync(roaming)
  try {
    install(older!)
    // Installing it once more asks the installed program to quit. None is open, and asking leaves no data folder behind.
    install(older!)
    expect(existsSync(home)).toBe(false)

    // The older version is open, with something saved in it.
    let { app } = await start(null)
    const first = await versionOf(app)
    await thing.save(await pages(app), 'made with the older version')
    // On Windows the data lies in the part of the person's folder that stays on this computer.
    expect(existsSync(path.join(home, 'database', 'PG_VERSION'))).toBe(true)
    expect(existsSync(path.join(home, 'database', 'postmaster.pid'))).toBe(true)
    expect(existsSync(roaming)).toBe(roamingBefore)
    expect(existsSync(path.join(roaming, 'postmaster.pid'))).toBe(false)
    expect(JSON.parse(readFileSync(path.join(home, 'version.json'), 'utf8'))).toEqual({ version: first })

    // The newer file is installed over it. Its installer closes the open program in the clean way first.
    install(newer!)
    await ended(app)
    await noneLeft()
    stoppedCleanly()
    expect(existsSync(path.join(process.env.LOCALAPPDATA!, `${product.name}-updater`))).toBe(false)

    ;({ app } = await start(null))
    const second = await versionOf(app)
    expect(isNewer(second, first), `${second} is newer than ${first}`).toBe(true)
    let page = await pages(app)
    expect(await thing.isThere(page, 'made with the older version')).toBe(true)
    await thing.save(page, 'made with the newer version')
    expect(messages(home)).toEqual([])
    await quit(app)
    await noneLeft()
    stoppedCleanly()
    expect(JSON.parse(readFileSync(path.join(home, 'version.json'), 'utf8'))).toEqual({ version: second })

    // The older file over the newer one: it does not open data that a newer version used.
    install(older!)
    const program = startPlain(null)
    try {
      await expect.poll(() => messages(home).at(-1)?.message, { timeout: 60_000 }).toBe(`This is an older version of ${product.title}`)
      expect(messages(home).at(-1)!.detail).toBe(`Your data was last used with version ${second}. This is version ${first}, which may not read it correctly, so it does not start. Install the newest version.`)
    } finally {
      endPlain(program)
    }
    await noneLeft()

    install(newer!)
    ;({ app } = await start(null))
    page = await pages(app)
    expect(await thing.isThere(page, 'made with the older version')).toBe(true)
    expect(await thing.isThere(page, 'made with the newer version')).toBe(true)

    // Removed while it is open: the program's own uninstaller closes it in the clean way, and the data stays.
    expect(spawnSync(path.join(programFolder, `Uninstall ${product.title}.exe`), ['/S'], { timeout: 600_000 }).status).toBe(0)
    await ended(app)
    await expect.poll(() => existsSync(programFile()), { timeout: 180_000 }).toBe(false)
    await noneLeft()
    stoppedCleanly()
    expect(existsSync(path.join(home, 'database', 'PG_VERSION'))).toBe(true)
    expect(existsSync(path.join(process.env.LOCALAPPDATA!, `${product.name}-updater`))).toBe(false)
  } finally {
    // The data folder was made by this test (it does not run when there is one already).
    endAll()
    await noneLeft()
    removeDataFolder(home)
  }
})
