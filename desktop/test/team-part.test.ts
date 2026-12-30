import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { product } from '../src/product.js'
import type { TeamHost } from '../src/team.js'
import type { TeamHealth } from '../src/team-words.js'
import * as electron from './electron.js'
import { PLAIN_TEXT, SERVER, TEXT, textOf } from './team-commands.js'

// The window program's part of a team (src/team.ts) with a stand-in for Electron and for the rest of the window program.
// The commands of the server are run for real, as programs of their own: a small file plays the server and writes down how it was called.
const stand = vi.hoisted(() => ({ electron: null as unknown, preload: false }))
vi.mock('electron', () => stand.electron as object)
// The file for the pages is made when the program is built. A test says whether it is there.
vi.mock('node:fs', async (real) => {
  const fs = await real<typeof import('node:fs')>()
  const existsSync = (file: string) => (/[\\/]preload\.cjs$/.test(String(file)) ? stand.preload : fs.existsSync(file))
  return { ...fs, default: { ...fs, existsSync }, existsSync }
})
stand.electron = electron
const { fresh, seen, powerMonitor } = electron

type Item = { label?: string; type?: string; click?: () => void }
const SURE = 'Join the team on the computer "FRONT-DESK"?'
const LOST = 'What you typed and did not save yet is lost: the window closes and opens again.'
const MAIN: TeamHealth = { ok: true, app: product.name, busy: false, office: { on: true, keepAwake: false, others: 0 } }
const ALONE: TeamHealth = { ok: true, app: product.name, busy: false, office: { on: false, keepAwake: false, others: 0 } }

let folder: string, joinedFile: string
let open = true
let did: string[] = []
let window: electron.BrowserWindow
let team: ReturnType<typeof import('../src/team.js')['teamPart']>

const until = async (what: () => unknown) => { await vi.waitFor(() => { expect(what()).toBeTruthy() }, { timeout: 20_000, interval: 20 }) }
const box = async (at: number) => { await until(() => seen.boxes.length > at); return seen.boxes[at]! }
const ran = (): { words: string[]; flags: string[]; database: string | null }[] => (existsSync(path.join(folder, 'ran.txt')) ? readFileSync(path.join(folder, 'ran.txt'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [])
const labels = (items: Item[]): string[] => items.map((item) => item.label ?? `(${item.type})`)
const click = (items: Item[], label: string): void => { const item = items.find((one) => one.label === label); if (!item?.click) throw new Error(`The menu has no "${label}".`); item.click() }
const file = (): Item[] => team.fileItems([{ label: 'Back up…' }]) as Item[]
const settle = () => new Promise<void>((done) => { setTimeout(done, 150) })

beforeEach(async () => {
  folder = mkdtempSync(path.join(tmpdir(), 'team-part-'))
  joinedFile = path.join(folder, 'joined.json')
  writeFileSync(path.join(folder, 'server.mjs'), SERVER)
  fresh(path.join(folder, 'home'), folder)
  open = true
  did = []
  // The window program has no setting for a database of its own: what a command learns of one, it was given on purpose.
  delete process.env.DATABASE_URL
  window = new electron.BrowserWindow()
  window.webContents.url = 'http://127.0.0.1:4620/sales'
  window.show()
  const host: TeamHost = {
    program: { node: process.execPath, server: path.join(folder, 'server.mjs'), logo: path.join(folder, 'logo.png') },
    joinedFile, serverFolder: folder, address: 'http://127.0.0.1:4620',
    window: () => window as never, showWindow: () => { did.push('show'); window.show() }, isOpen: () => open,
    ask: async (options) => (await electron.dialog.showMessageBox(options)).response,
    say: async (message, detail = '') => (await electron.dialog.showMessageBox({ message, detail, buttons: ['OK'] })).response,
    openOutside: (url) => { did.push(`outside ${url}`) }, ownAddress: (url) => url.startsWith('http://127.0.0.1:4620/'),
    databaseUrl: () => 'postgres://made-up:made-up@127.0.0.1:50123/sales',
    changeRole: async (text, change, page) => {
      let opens: unknown
      try { opens = await change() } catch (error) { did.push(`not changed: ${(error as Error).message}`); return true }
      did.push(`role: ${text}${typeof opens === 'string' ? ` -> ${opens}` : page ? ` -> ${page}` : ''}`)
      return true
    },
    showPage: (page) => { did.push(`page ${page}`) },
  }
  team = (await import('../src/team.js')).teamPart(host)
  team.begin()
})
afterEach(() => { team.end(); stand.preload = false; rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })

test('the menu offers joining to a program with its own data, and a new text and leaving to one that joined', () => {
  expect(labels(file())).toEqual(['Back up…', 'Join a team…', '(separator)'])
  expect(labels(team.helpItems() as Item[])).toEqual(["An admin can't sign in…"])
  expect(team.joined()).toBe(false)
  // After joining the data is on another computer: what belongs to the own data is not offered.
  writeFileSync(joinedFile, '{}')
  expect(team.joined()).toBe(true)
  expect(labels(file())).toEqual(['New text from the admin…', 'Leave the team…', '(separator)'])
  expect(team.helpItems()).toEqual([])
  expect(team.pagePreferences()).toEqual({})
})

test('the pages of a program with its own data get their one request to the window program, the pages of another computer get none', () => {
  // Without the file nobody gets it.
  expect(team.pagePreferences()).toEqual({})
  stand.preload = true
  expect(Object.keys(team.pagePreferences())).toEqual(['preload'])
  expect(team.pagePreferences().preload).toMatch(/[\\/]preload\.cjs$/)
  writeFileSync(joinedFile, '{}')
  expect(team.pagePreferences()).toEqual({})
  rmSync(joinedFile)
  expect(Object.keys(team.pagePreferences())).toEqual(['preload'])
})

test('Join a team reads the text from where the person copied it to, gives it to the server\'s command, and starts for the team', async () => {
  seen.clipboard = TEXT
  click(file(), 'Join a team…')
  const asked = await box(0)
  expect(asked.message).toBe('Join a team')
  expect(asked.detail).toContain('begins with "SalesSuiteTeam"')
  expect(asked.detail).toContain('What you entered on this computer so far stays here and comes back when you leave the team.')
  expect(asked.buttons).toEqual(['Join', 'Cancel'])
  expect(ran()).toEqual([])
  asked.answer('Join')
  // The name of the main computer is asked before anything is written down. It is all the person can tell a false text by.
  const sure = await box(1)
  expect(sure.message).toBe(SURE)
  expect(sure.detail).toBe(`The text names "FRONT-DESK" as the main computer of your team. If you don't know a computer of this name, press "Cancel" and ask your admin by phone or in person.\n\n${LOST}`)
  expect(sure.buttons).toEqual(['Join', 'Cancel'])
  expect(ran()).toEqual([{ words: ['join-text', joinedFile, '--look'], flags: [], database: null }])
  expect([existsSync(joinedFile), did, seen.clipboard]).toEqual([false, [], TEXT])
  sure.answer('Join')
  await until(() => did.length === 1)
  // The page for the invitation opens next. The token is in the part of the address that is never sent anywhere.
  expect(did).toEqual(['role: Joining your team… -> /invitation#one-time_token.123'])
  expect(JSON.parse(readFileSync(joinedFile, 'utf8'))).toEqual({ name: 'FRONT-DESK' })
  // The text went in through standard input: it is in no command line. The command knows nothing of the database.
  expect(ran().slice(1)).toEqual([{ words: ['join-text', joinedFile], flags: [], database: null }])
  expect(seen.boxes).toHaveLength(2)
  // The text with the invitation is not left where the next paste would put it.
  expect(seen.clipboard).toBe('')
})

test('a person who does not know the name of the main computer says no, and nothing is written down', async () => {
  seen.clipboard = textOf({ v: 1, id: 'team-id-0123456789', name: 'A "friendly"\n computer\u0007', once: 'one-time_token.123' })
  click(file(), 'Join a team…');
  (await box(0)).answer('Join')
  const sure = await box(1)
  // A name is shown on one line, and nothing in it passes for its end.
  expect(sure.message).toBe('Join the team on the computer "A friendly computer"?')
  sure.answer('Cancel')
  await settle()
  expect([did, existsSync(joinedFile), ran().length]).toEqual([[], false, 1])
  // Not used: the text stays where the person copied it to.
  expect(seen.clipboard).toContain('SalesSuiteTeam1/')
})

test('the text that is written down is the one the person was asked about, and something copied since stays where it is', async () => {
  seen.clipboard = TEXT
  click(file(), 'Join a team…');
  (await box(0)).answer('Join')
  const sure = await box(1)
  seen.clipboard = 'a telephone number'
  sure.answer('Join')
  await until(() => did.length === 1)
  expect(did).toEqual(['role: Joining your team… -> /invitation#one-time_token.123'])
  expect(seen.clipboard).toBe('a telephone number')
})

test('when it can\'t be written down which team was joined, nothing changes and the person is told why', async () => {
  seen.clipboard = TEXT
  writeFileSync(path.join(folder, 'full'), '')
  click(file(), 'Join a team…');
  (await box(0)).answer('Join');
  (await box(1)).answer('Join')
  await until(() => did.length === 1)
  expect(did).toEqual(['not changed: The disk is full.'])
  expect([existsSync(joinedFile), seen.clipboard]).toEqual([false, TEXT])
})

test('Join a team does nothing when the person says no, and joins without a page for an invitation when the text has none', async () => {
  seen.clipboard = PLAIN_TEXT
  click(file(), 'Join a team…');
  (await box(0)).answer('Cancel')
  await settle()
  expect([ran(), did, existsSync(joinedFile)]).toEqual([[], [], false])
  click(file(), 'Join a team…');
  (await box(1)).answer('Join');
  (await box(2)).answer('Join')
  await until(() => did.length === 1)
  expect(did).toEqual(['role: Joining your team… -> /'])
})

test('a text that can\'t be used is said in the command\'s own sentence, and the person tries again with the right one', async () => {
  seen.clipboard = 'Hello, here is the text you asked for.'
  click(file(), 'Join a team…');
  (await box(0)).answer('Join')
  const wrong = await box(1)
  expect(wrong.message).toBe("This text can't be used")
  expect(wrong.detail).toBe('This isn\'t a text for joining a team. Ask the admin of your team for it.\n\nCopy the whole text again, from "SalesSuiteTeam" to "end", then press "Try again".')
  expect(wrong.buttons).toEqual(['Try again', 'Cancel'])
  expect(existsSync(joinedFile)).toBe(false)
  // Nothing copied at all: no command is needed to say so.
  seen.clipboard = '  '
  wrong.answer('Try again')
  const empty = await box(2)
  expect(empty.detail).toContain('There is no text to read. Mark the whole text that your admin sent you, copy it, then try again.')
  expect(ran()).toHaveLength(1)
  seen.clipboard = TEXT
  empty.answer('Try again');
  (await box(3)).answer('Join')
  await until(() => did.length === 1)
  expect(did).toEqual(['role: Joining your team… -> /invitation#one-time_token.123'])
  // Or the person gives up: nothing is joined.
  rmSync(joinedFile)
  did = []
  seen.clipboard = 'no'
  click(file(), 'Join a team…');
  (await box(4)).answer('Join');
  (await box(5)).answer('Cancel')
  await settle()
  expect([did, existsSync(joinedFile)]).toEqual([[], false])
})

test('the main computer of a team can\'t join another team, and nothing is asked while the program is busy with something else', async () => {
  team.seen(MAIN)
  seen.clipboard = TEXT
  click(file(), 'Join a team…')
  const no = await box(0)
  expect(no.message).toBe('This computer is the main computer of a team')
  expect(no.detail).toContain('turn team mode off first: Settings, Office.')
  no.answer('OK')
  await settle()
  expect([ran(), did, existsSync(joinedFile)]).toEqual([[], [], false])
  team.seen(ALONE)
  open = false
  click(file(), 'Join a team…')
  await settle()
  expect(seen.boxes).toHaveLength(1)
})

test('a new text from the admin is taken by a program that has joined, and only by that', async () => {
  writeFileSync(joinedFile, '{}')
  seen.clipboard = TEXT
  click(file(), 'New text from the admin…')
  const asked = await box(0)
  expect(asked.message).toBe('A new text from your admin')
  expect(asked.buttons).toEqual(['Use it', 'Cancel'])
  asked.answer('Use it')
  const sure = await box(1)
  expect(sure.message).toBe('Connect to the computer "FRONT-DESK"?')
  expect(sure.buttons).toEqual(['Connect', 'Cancel'])
  expect(readFileSync(joinedFile, 'utf8')).toBe('{}')
  sure.answer('Connect')
  await until(() => did.length === 1)
  expect(did).toEqual(['role: Connecting to your team… -> /invitation#one-time_token.123'])
  expect(ran()).toEqual([{ words: ['join-text', joinedFile, '--look'], flags: [], database: null }, { words: ['join-text', joinedFile], flags: [], database: null }])
  expect(JSON.parse(readFileSync(joinedFile, 'utf8'))).toEqual({ name: 'FRONT-DESK' })
  expect(seen.clipboard).toBe('')
})

test('Leave the team asks first, signs the person out on the main computer, and brings the own data back', async () => {
  writeFileSync(joinedFile, '{}')
  click(file(), 'Leave the team…')
  const asked = await box(0)
  expect(asked.message).toBe('Leave the team?')
  expect(asked.detail).toContain(`Nothing changes for the team, and its data stays on its main computer. To come back, join again with a text from your admin.\n\n${LOST}`)
  expect(asked.buttons).toEqual(['Leave the team', 'Cancel'])
  asked.answer('Cancel')
  await settle()
  expect([did, existsSync(joinedFile), window.webContents.scripts]).toEqual([[], true, []])
  click(file(), 'Leave the team…');
  (await box(1)).answer('Leave the team')
  await until(() => did.length === 1)
  expect(did).toEqual(['role: Leaving the team…'])
  expect(existsSync(joinedFile)).toBe(false)
  expect(window.webContents.scripts).toHaveLength(1)
  expect(window.webContents.scripts[0]).toContain("fetch('/api/team/sign-out', { method: 'POST'")
  // Afterwards the menu is the one of a program with its own data again.
  expect(labels(file())).toEqual(['Back up…', 'Join a team…', '(separator)'])
})

test('Leave the team runs nothing in a page that is not the program\'s own', async () => {
  writeFileSync(joinedFile, '{}')
  window.webContents.url = 'https://example.com/'
  click(file(), 'Leave the team…');
  (await box(0)).answer('Leave the team')
  await until(() => did.length === 1)
  expect(window.webContents.scripts).toEqual([])
  expect(existsSync(joinedFile)).toBe(false)
})

test('the window of the main computer stays as an icon while others may work, says so once, and comes back with a click', async () => {
  expect(team.staysForOthers()).toBe(false)
  team.seen(MAIN)
  expect(team.staysForOthers()).toBe(true)
  team.stayAsIcon(window as never)
  expect(window.isVisible()).toBe(false)
  expect(seen.trays).toHaveLength(1)
  const icon = seen.trays[0]!
  expect(icon.toolTip).toBe(`${product.title}: open for your team`)
  expect(labels(icon.menu as Item[])).toEqual([`Open ${product.title}`, '(separator)', 'Quit'])
  const told = await box(0)
  expect(told.message).toBe(`${product.title} stays open for your team`)
  expect(told.detail).toContain('The others in your team can go on working as long as this computer is on and awake. Click the icon to open the window again or to quit.')
  told.answer('OK')
  // A click on the icon: the window is back, and the icon is gone.
  icon.emit('click')
  expect(window.isVisible()).toBe(true)
  expect(seen.trays).toEqual([])
  // The second time nothing is explained again, and there is one icon, however often the window is closed.
  team.stayAsIcon(window as never)
  team.stayAsIcon(window as never)
  expect(seen.trays).toHaveLength(1)
  click(seen.trays[0]!.menu as Item[], `Open ${product.title}`)
  expect(window.isVisible()).toBe(true)
  expect(seen.trays).toEqual([])
  await settle()
  expect(seen.boxes).toHaveLength(1)
})

test('when team mode is turned off while the window is out of sight, the window comes back; the end of the program takes the icon away', () => {
  team.seen(MAIN)
  team.stayAsIcon(window as never)
  did = []
  team.seen(MAIN)
  expect([did, window.isVisible()]).toEqual([[], false])
  team.seen(ALONE)
  expect(did).toEqual(['show'])
  expect(window.isVisible()).toBe(true)
  expect(seen.trays).toEqual([])
  expect(team.staysForOthers()).toBe(false)
  team.seen(MAIN)
  team.stayAsIcon(window as never)
  expect(seen.trays).toHaveLength(1)
  team.end()
  expect(seen.trays).toEqual([])
})

test('Quit asks first on the main computer of a team, with other words when somebody is at work, and holds the answer for a while', async () => {
  let quits = 0
  const quit = () => { quits += 1 }
  // One person, and a computer that joined: no question.
  expect(team.mayQuit(quit)).toBe(true)
  team.seen({ ok: true, app: product.name, busy: false, joined: true, main: 'here', mainName: 'FRONT-DESK', mainVersion: '1.0.0' })
  expect(team.mayQuit(quit)).toBe(true)
  expect(seen.boxes).toEqual([])

  team.seen({ ...MAIN, office: { on: true, keepAwake: false, others: 2 } })
  expect(team.mayQuit(quit)).toBe(false)
  const busy = await box(0)
  expect([busy.message, busy.detail, busy.buttons]).toEqual([`Others are working in ${product.title} on this computer`, 'If you quit, they have to wait.', ['Quit', 'Keep it open']])
  // Asked once, however often quitting is tried meanwhile.
  expect(team.mayQuit(quit)).toBe(false)
  expect(seen.boxes).toHaveLength(1)
  busy.answer('Keep it open')
  await settle()
  expect(quits).toBe(0)

  team.seen(MAIN)
  expect(team.mayQuit(quit)).toBe(false)
  const alone = await box(1)
  expect([alone.message, alone.detail]).toEqual(['This is the main computer of your team', `While ${product.title} is closed here, nobody else in your team can work in it.`])
  alone.answer('Quit')
  await until(() => quits === 1)
  // The yes holds for the quitting that follows it.
  expect(team.mayQuit(quit)).toBe(true)
  expect([quits, seen.boxes.length]).toEqual([1, 2])
})

test('the computer is kept awake for the others only when the admin wants it, only as the main computer, and never on battery', () => {
  const awake = (health: TeamHealth) => { team.seen(health); return seen.awake.length }
  const wanted: TeamHealth = { ...MAIN, office: { on: true, keepAwake: true, others: 0 } }
  expect(awake(MAIN)).toBe(0)
  expect(awake(wanted)).toBe(1)
  // Every look says the same: one thing keeps the computer awake, not one more each time.
  expect(awake(wanted)).toBe(1)
  // The plug is pulled and put back.
  seen.onBattery = true
  powerMonitor.emit('on-battery')
  expect(seen.awake).toEqual([])
  expect(awake(wanted)).toBe(0)
  seen.onBattery = false
  powerMonitor.emit('on-ac')
  expect(seen.awake).toHaveLength(1)
  // The admin switches it off again, team mode is turned off, the program ends.
  expect(awake(MAIN)).toBe(0)
  expect(awake(wanted)).toBe(1)
  expect(awake(ALONE)).toBe(0)
  expect(awake(wanted)).toBe(1)
  team.end()
  expect(seen.awake).toEqual([])
  // A computer that joined never stays awake for anybody, whatever it is told.
  expect(awake({ ok: true, app: product.name, busy: false, joined: true, main: 'here', office: { keepAwake: true } })).toBe(0)
})

test('a newer version on the main computer is said once, with the way to the download', async () => {
  const joined: TeamHealth = { ok: true, app: product.name, busy: false, joined: true, main: 'here', mainName: 'FRONT-DESK', mainVersion: '9.0.0' }
  team.seen(joined)
  const notice = await box(0)
  expect(notice.message).toBe(`The main computer has a newer version of ${product.title}`)
  expect(notice.buttons).toEqual(['Open the download page', 'Later'])
  team.seen(joined)
  notice.answer('Open the download page')
  await until(() => did.length === 1)
  expect(did).toEqual([`outside ${product.repository}/releases/latest`])
  expect(seen.boxes).toHaveLength(1)
})

test('only the program\'s own page in the main window may ask for a folder or for joining', async () => {
  const [pick, join] = [seen.handlers.get('sales-suite:pick-folder')!, seen.handlers.get('sales-suite:join-team')!]
  expect(seen.handlers.size).toBe(2)
  const page = window.webContents
  const fromPage = { sender: page, senderFrame: page.mainFrame }
  seen.picked = 'D:\\Backups of the team'
  expect(await pick(fromPage)).toBe('D:\\Backups of the team')
  seen.picked = null
  expect(await pick(fromPage)).toBeNull()
  seen.picked = 'D:\\Backups of the team'
  // A frame inside the page, another window, a page from elsewhere, another session, and a program that joined a team.
  const other = new electron.BrowserWindow()
  other.webContents.url = page.url
  for (const event of [{ sender: page, senderFrame: { url: page.url } }, { sender: page, senderFrame: null }, { sender: other.webContents, senderFrame: other.webContents.mainFrame }]) {
    expect(await pick(event)).toBeNull()
    expect(await join(event)).toBe(false)
  }
  page.url = 'https://example.com/sales'
  expect(await pick(fromPage)).toBeNull()
  expect(await join(fromPage)).toBe(false)
  page.url = 'http://127.0.0.1:4620/sales'
  page.session = { ...page.session }
  expect(await pick(fromPage)).toBeNull()
  page.session = electron.session.defaultSession
  writeFileSync(joinedFile, '{}')
  expect(await pick(fromPage)).toBeNull()
  expect(await join(fromPage)).toBe(false)
  rmSync(joinedFile)
  await settle()
  expect(seen.boxes).toEqual([])
  // The page's own button for joining opens the same question as the menu. The page learns only that it was opened.
  seen.clipboard = TEXT
  expect(await join(fromPage)).toBe(true)
  const asked = await box(0)
  expect(asked.message).toBe('Join a team')
  open = false
  expect(await join(fromPage)).toBe(false)
  asked.answer('Cancel')
})

test('an admin who can\'t sign in gets a new sign-in on the main computer: the command is run beside the program, and the text is copied or opened', async () => {
  click(team.helpItems() as Item[], "An admin can't sign in…")
  const sure = await box(0)
  expect(sure.message).toBe('Give an admin a new sign-in?')
  expect(sure.buttons).toEqual(['Go on', 'Cancel'])
  sure.answer('Cancel')
  await settle()
  expect(ran()).toEqual([])

  click(team.helpItems() as Item[], "An admin can't sign in…");
  (await box(1)).answer('Go on')
  // More than one admin: the person says which.
  const which = await box(2)
  expect(which.message).toBe('Which admin?')
  expect(which.buttons).toEqual(['Dana Ashdown (dana)', 'Alex Birchwood (alex)', 'Cancel'])
  which.answer('Alex Birchwood (alex)')
  const reset = await box(3)
  expect(reset.message).toBe('The sign-in is reset')
  expect(reset.detail).toContain('The sign-in of alex is reset. They are signed out everywhere, and their old password, authenticator and recovery codes are worth nothing.')
  expect(reset.detail).not.toContain('SalesSuiteTeam')
  expect(reset.buttons).toEqual(['Choose a new password here', 'Copy the text', 'Close'])
  // The command ran on the program's own database, with the system's certificates, and the name as its only word.
  expect(ran()).toEqual([
    { words: ['reset-admin'], flags: ['--use-system-ca'], database: 'postgres://made-up:made-up@127.0.0.1:50123/sales' },
    { words: ['reset-admin', 'alex'], flags: ['--use-system-ca'], database: 'postgres://made-up:made-up@127.0.0.1:50123/sales' },
  ])
  reset.answer('Copy the text')
  await until(() => seen.clipboard !== '')
  expect(seen.clipboard).toBe(TEXT)
  expect(did).toEqual([])

  // The admin sits at this computer: the page for the new password opens here.
  click(team.helpItems() as Item[], "An admin can't sign in…");
  (await box(4)).answer('Go on');
  (await box(5)).answer('Dana Ashdown (dana)');
  (await box(6)).answer('Choose a new password here')
  await until(() => did.length === 2)
  expect(did).toEqual(['show', 'page /invitation#one-time_token.123'])
})

test('the note that makes the next start delete is on the disk before anything changes, and goes when everything the pages kept is deleted', async () => {
  const { changeWhose, mustForget } = await import('../src/kept.js')
  const mark = path.join(folder, 'forget-pages')
  const order: string[] = []
  const went = await changeWhose(mark, async () => { order.push(`stop: note ${mustForget(mark)}`) }, () => { order.push(`change: note ${mustForget(mark)}, deleted ${seen.cleared.length}`); return '/first-page' })
  expect(went).toEqual({ done: true, result: '/first-page' })
  expect(order).toEqual(['stop: note true', 'change: note true, deleted 0'])
  expect([seen.cleared, mustForget(mark)]).toEqual([['cache', 'code', 'storage', 'passwords'], false])
  // A change that does not work: its reason comes back, and everything is deleted all the same.
  seen.cleared.length = 0
  const failed = await changeWhose(mark, async () => {}, () => { throw new Error('The disk is full.') })
  expect(failed.done === false && (failed.why as Error).message).toBe('The disk is full.')
  expect([seen.cleared.length, mustForget(mark)]).toEqual([4, false])
  // When deleting itself does not work, the note stays for the next start, whichever part it was.
  for (const part of ['cache', 'code', 'storage', 'passwords']) {
    seen.clearFails = part
    await expect(changeWhose(mark, async () => {}, () => {})).rejects.toThrow(`${part} did not work.`)
    expect(mustForget(mark)).toBe(true)
  }
})
