import { app, BrowserWindow, dialog, Menu, nativeImage, Notification, powerMonitor, powerSaveBlocker, screen, session, shell, Tray, type MenuItemConstructorOptions, type MessageBoxOptions, type MessageBoxSyncOptions } from 'electron'
import { copyFileSync, appendFileSync, createWriteStream, existsSync, mkdirSync, openAsBlob, readFileSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { backToOld, backupCommand, endCommand, isNewer, keepNew, keepOwnSettings, OLD_FORMAT, putInPlace, readManifest, refusal, rename, tidyAfterRestore, unpack, unpackFolder } from './backup.js'
import { changeWhose, forgetPages, mustForget, type Changed } from './kept.js'
import { startPage } from './start-page.js'
import { teamPart } from './team.js'
import { startPrinter } from './pdf.js'
import { dataPlaces, programPlaces, sameName } from './places.js'
import { DatabaseDown, Postgres } from './postgres.js'
import { product } from './product.js'
import { trimLog, wait } from './run.js'
import { address, health, programOnPort, sameFile, Server, ServerDown } from './server.js'

/** `--quit` comes from the installer: the program that is open closes in the clean way, and this call waits for it. */
const QUIT = '--quit'
const quitting = process.argv.includes(QUIT)
const windows = process.platform === 'win32', mac = process.platform === 'darwin'
const givenDataFolder = app.commandLine.getSwitchValue('user-data-dir')
const ownDataFolder = givenDataFolder !== ''
const localDataFolder = windows && !ownDataFolder && process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, product.title) : ''

// The installer's call leaves nothing behind: without a data folder no copy of the program is open, and looking further would make the folder.
const nothingOpen = quitting && !existsSync(givenDataFolder || localDataFolder || app.getPath('userData'))
if (nothingOpen) app.exit(0)

// On Windows the data lies in the part of the person's folder that stays on this computer. The other part can be copied
// to a server at each sign-in or lie on a network drive, where a database is not safe. This has to be set before anything asks for the folder.
if (localDataFolder && !nothingOpen) app.setPath('userData', localDataFolder)

// A folder named at the start that can't be used (its drive is not connected, or nothing may be written there) is quietly
// replaced by the usual one of the system. The program would open there with an empty database, so it says so and ends instead.
const usualFolder = path.join(app.getPath('appData'), app.getName())
const folderRefused = ownDataFolder && ((sameName(app.getPath('userData'), usualFolder) && !sameName(path.resolve(givenDataFolder), usualFolder)) || (!quitting && !canWrite(app.getPath('userData'))))
/**
 * Tried with a small file: the rights of a folder can't be read in a way that is always true. And with a copy of it, because Node.js writes
 * a file past the rights of a folder when an administrator's command line has handed on the privilege for that. Chromium and the database can't.
 */
function canWrite(folder: string): boolean {
  const trial = path.join(folder, `can-write-${process.pid}`)
  try { mkdirSync(folder, { recursive: true }); writeFileSync(trial, ''); copyFileSync(trial, `${trial}-2`); return true } catch { return false }
  finally { for (const file of [trial, `${trial}-2`]) try { rmSync(file, { force: true }) } catch { /* nothing could be written, or it can't be taken away again */ } }
}

app.setAppUserModelId(`io.github.lindenaaron1.${product.name}`)
const program = programPlaces(app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'resources'))
const places = dataPlaces(app.getPath('userData'))
const postgres = new Postgres(program.postgresBin, program.postgresShare, places)
const server = new Server(program, places)
/** A restore makes the new data here, with a database of its own, while the present data stays as it is. */
const besidePlaces = { ...dataPlaces(unpackFolder(places)), logs: path.join(places.logs, 'restoring') }
const besideDatabase = new Postgres(program.postgresBin, program.postgresShare, besidePlaces)

let window: BrowserWindow | null = null
let splash: BrowserWindow | null = null
let tray: Tray | null = null
let printer: { url: string; close: () => void } | null = null
let databaseUrl = ''
let state: 'starting' | 'open' | 'working' | 'closing' = 'starting'
let busy = false
let awake: number | null = null
let toldAboutIcon = false
/** The window may really close now (the question whether data is loading is answered). */
let mayClose = false
/** The clean stop of the database is done. */
let databaseStopped = false
/** The page that the program itself is showing anew, after a backup or a restore: it does not hold that up. */
let leaving: Electron.WebContents | null = null
/** A quit that asks no page: the installer's, the computer's, or after a start that did not work. */
let sure = false
/** Windows is ending the session. It waits for the clean stop only while a window is on the screen, so the windows stay there. */
let windowStays = false
/** The main window waits for the windows that a page opened, and closes after the last of them. */
let mainCloses = false
/** The person closed the window during a backup or a restore: the program ends when that is done and told. */
let quitAfterWork = false
/** Windows whose closing has reached their page. A page with typing that is not saved is then asked about closing. */
const closing = new WeakSet<BrowserWindow>()
/** Windows whose page was sent the closing and has not answered yet, each with the timer that then asks the person. */
const unanswered = new WeakMap<BrowserWindow, NodeJS.Timeout>()
/** So long a page may take to agree to its closing. */
const PAGE_ANSWERS = 10_000
/** Windows with a question about their typing open: one question at a time is enough. */
const asking = new WeakSet<BrowserWindow>()
/** Pages the person has agreed to leave. */
const agreed = new WeakSet<Electron.WebContents>()
/** Pages that View, Reload shows anew. */
const reloading = new WeakSet<Electron.WebContents>()
/** The message that the program stopped or does not answer is on the screen. */
let offering = false
/** Ends when the program closes: a question that is still open then goes away by itself and changes nothing any more. */
const questions = new AbortController()
/** The state as it is now. (After `state = …` the type checker would take it for unchanged across an `await`.) */
const stateNow = (): typeof state => state

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code ?? ''
/** What went wrong, in words a person can act on. */
function errorText(error: unknown): string {
  const code = codeOf(error), file = (error as NodeJS.ErrnoException | null)?.path
  if (code === 'ENOSPC') return 'The disk is full. Make room on it, then try again.'
  if (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') return `${file ? `"${file}"` : 'A file that is needed'} is in use by another program or may not be changed. A virus scanner or a sync tool can hold a file for a moment. Close other programs, then try again.`
  if (code === 'ENOENT') return `A file is missing${file ? `: ${file}` : ''}.`
  if (code === 'EFBIG' || code === 'ERR_FS_FILE_TOO_LARGE') return 'The file is too large.'
  if (error instanceof TypeError && /fetch failed/i.test(error.message)) return `${product.title} did not answer.`
  return error instanceof Error ? error.message : String(error)
}
/** A sentence about the disk when it is nearly full, else nothing. */
function diskText(): string {
  try {
    const { bavail, bsize } = statfsSync(places.folder)
    const free = Number(bavail) * Number(bsize)
    return free < 500_000_000 ? `\n\nThe disk is nearly full: only ${Math.round(free / 1_000_000)} MB are free. Make room on it first.` : ''
  } catch {
    return ''
  }
}

const ownAddress = (url: string) => { try { const { origin } = new URL(url); return origin === address || origin === `http://localhost:${product.port}` } catch { return false } }
const openOutside = (url: string) => { if (/^(https?|mailto|tel):/i.test(url)) void shell.openExternal(url) }

/** Every message is also written down in the data folder, with the answers it offered, for whoever helps. */
function note(message: string, detail = '', buttons: readonly string[] = []) {
  try {
    mkdirSync(places.logs, { recursive: true })
    appendFileSync(places.messages, `${JSON.stringify({ at: new Date().toISOString(), message, detail, ...(buttons.length > 1 ? { buttons } : {}) })}\n`)
  } catch { /* the message itself matters more */ }
}
async function ask(options: MessageBoxOptions): Promise<number> {
  note(options.message, options.detail, options.buttons)
  return (await dialog.showMessageBox({ title: product.title, ...options })).response
}
/** A question that belongs to a window. It holds up nothing else: the program can still be asked to quit, and the computer to switch off. */
const askHere = (options: MessageBoxOptions) => ask({ signal: questions.signal, ...options })
async function askAt(owner: BrowserWindow, options: MessageBoxOptions): Promise<number> {
  note(options.message, options.detail, options.buttons)
  return (await dialog.showMessageBox(owner, { title: product.title, signal: questions.signal, ...options })).response
}
const say = (message: string, detail = '', type: 'info' | 'error' = 'info') => ask({ type, message, detail, buttons: ['OK'] })

/** What the program does for a team in one office: as its main computer, or as a computer that joined. */
const team = teamPart({
  program, joinedFile: places.joined, serverFolder: places.server, address,
  // Its questions go away by themselves when the program closes.
  window: () => window, showWindow, isOpen: () => state === 'open', ask: askHere, say, openOutside, ownAddress,
  databaseUrl: () => databaseUrl, changeRole, showPage,
})

function showSplash(text: string) {
  if (!splash || splash.isDestroyed()) {
    splash = new BrowserWindow({ width: 440, height: 300, frame: false, resizable: false, maximizable: false, fullscreenable: false, center: true, show: false, title: product.title, icon: program.logo, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
    splash.once('ready-to-show', () => splash?.show())
  }
  const logo = `data:image/png;base64,${readFileSync(program.logo).toString('base64')}`
  void splash.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(startPage(product.title, text, logo))}`)
}
function closeSplash() {
  if (splash && !splash.isDestroyed()) splash.destroy()
  splash = null
}

function showWindow() {
  if (state === 'closing') return
  quitAfterWork = false
  if (!window) {
    if (state === 'open') openWindow()
    // The start picture can be closed too (Alt+F4, or Cmd+W on a Mac).
    else if (splash?.isDestroyed()) showSplash('Starting…')
    else splash?.show()
    return
  }
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
  removeTray()
}

const secure = { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false } as const

function savedBounds(): Partial<Electron.Rectangle> & { maximized?: boolean } {
  try {
    const saved = JSON.parse(readFileSync(places.window, 'utf8')) as Electron.Rectangle & { maximized?: boolean }
    const visible = screen.getAllDisplays().some(({ workArea: a }) => saved.x < a.x + a.width - 100 && saved.x + saved.width > a.x + 100 && saved.y >= a.y - 10 && saved.y < a.y + a.height - 100)
    return visible && saved.width >= 600 && saved.height >= 400 ? saved : {}
  } catch {
    return {}
  }
}

/** The windows that a page opened and that show pages of the program, beside the main window. */
const openedByPages = (except: BrowserWindow | null = null) =>
  BrowserWindow.getAllWindows().filter((one) => one !== except && one !== window && one !== splash && !one.isDestroyed() && one.webContents.session === session.defaultSession)

/** A window that was out of sight comes back, so that the person sees what a question is about. */
function showForQuestion(owner: BrowserWindow) {
  if (owner.isMinimized()) owner.restore()
  owner.show()
  owner.focus()
}
/** The window stays, so nothing that waited for its closing goes on. */
function windowGoesOn(owner: BrowserWindow | null) {
  mayClose = false
  mainCloses = false
  quitAfterWork = false
  if (owner === window) removeTray()
}

/** The closing goes to the page now. A page that hangs would never agree, so after some seconds the person decides. */
function closingReachesPage(made: BrowserWindow) {
  closing.add(made)
  clearTimeout(unanswered.get(made))
  unanswered.set(made, setTimeout(() => {
    if (made.isDestroyed() || state === 'closing' || asking.has(made)) return
    asking.add(made)
    showForQuestion(made)
    void askAt(made, {
      type: 'warning', message: 'This page does not answer', detail: 'It may only be busy: then wait. If you close it now, what you typed and did not save yet is lost.',
      buttons: ['Wait', 'Close without saving'], defaultId: 0, cancelId: 0,
    }).then((response) => {
      asking.delete(made)
      if (made.isDestroyed() || stateNow() === 'closing') return
      if (response === 1) made.destroy()
      // The closing stays noted: a page that was only busy agrees or asks later, and then it is still about this closing.
      else windowGoesOn(made)
    })
  }, PAGE_ANSWERS))
}
const pageAnswered = (made: BrowserWindow) => { clearTimeout(unanswered.get(made)); unanswered.delete(made) }

/**
 * A page holds typing that is not saved, and its window is about to close or to show another page. True: go on at once.
 * Else the window stays as it is, and the person is asked; with "without saving" the same is done once more, and goes on.
 */
function leaveUnsaved(contents: Electron.WebContents): boolean {
  if (contents === leaving || state === 'closing' || agreed.delete(contents)) return true
  const owner = BrowserWindow.fromWebContents(contents)
  if (!owner || owner.isDestroyed()) return true
  pageAnswered(owner)
  const closes = closing.delete(owner), reloads = reloading.delete(contents)
  if (asking.has(owner)) { owner.focus(); return false }
  showForQuestion(owner)
  const options: MessageBoxSyncOptions = {
    type: 'question', message: closes ? 'Close without saving?' : 'Leave this page without saving?', detail: 'What you typed is not saved yet.',
    buttons: ['Keep typing', closes ? 'Close without saving' : 'Leave without saving'], defaultId: 0, cancelId: 0,
  }
  // A page that goes elsewhere by itself does not say where to, so it can't be sent there later: this question is answered on the spot.
  if (!closes && !reloads) {
    note(options.message, options.detail, options.buttons)
    return dialog.showMessageBoxSync(owner, { title: product.title, ...options }) === 1
  }
  asking.add(owner)
  void askAt(owner, options).then(async (response) => {
    // The page's "no" is over only after this event: a closing or a reload that is asked for before that is lost.
    await wait(50)
    asking.delete(owner)
    if (owner.isDestroyed() || stateNow() === 'closing') return
    if (response !== 1) { if (closes) windowGoesOn(owner); return }
    agreed.add(contents)
    if (closes) { owner.close(); return }
    contents.once('did-stop-loading', () => agreed.delete(contents))
    contents.reload()
  })
  return false
}

/** View, Reload. Known as such, so that a page with typing is asked about in the way that holds nothing up. */
function reload() {
  const contents = (BrowserWindow.getFocusedWindow() ?? window)?.webContents
  if (!contents || contents.session !== session.defaultSession) return
  reloading.add(contents)
  contents.once('did-stop-loading', () => reloading.delete(contents))
  contents.reload()
}

/** The process that shows a page has ended by itself, for example for lack of memory. The window stays empty then, and only a new load fills it. */
function pageCrashed(contents: Electron.WebContents, reason: string) {
  const owner = BrowserWindow.fromWebContents(contents)
  if (!owner || owner.isDestroyed() || owner === splash || state === 'closing' || reason === 'clean-exit' || asking.has(owner)) return
  pageAnswered(owner)
  // It was closing already, and there is no typing left to ask about.
  if (closing.has(owner)) { owner.destroy(); return }
  if (!owner.isVisible()) { contents.reload(); return }
  asking.add(owner)
  void askAt(owner, {
    type: 'error', message: 'This page stopped unexpectedly', detail: 'What you saved is safe. What you typed and did not save yet is lost.',
    buttons: ['Show it again', 'Close the window'], defaultId: 0, cancelId: 0,
  }).then((response) => {
    asking.delete(owner)
    if (owner.isDestroyed() || stateNow() === 'closing') return
    if (response === 1) owner.close()
    else contents.reload()
  })
}

/** Only the program's own pages open inside. Every other link goes to the normal browser. */
function guard(contents: Electron.WebContents) {
  if (contents.session !== session.defaultSession) {
    // The hidden window that prints a PDF: no new window, no other page, nothing is handed to the normal browser, and what it prints can't keep it open.
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event) => event.preventDefault())
    contents.on('will-redirect', (event) => event.preventDefault())
    contents.on('will-frame-navigate', (event) => event.preventDefault())
    contents.on('will-prevent-unload', (event) => event.preventDefault())
    return
  }
  // A page that wants to keep its window gets its way unless this event is taken: taking it means "go on without the page's consent".
  contents.on('will-prevent-unload', (event) => { if (leaveUnsaved(contents)) event.preventDefault() })
  contents.on('render-process-gone', (_event, { reason }) => pageCrashed(contents, reason))
  // Another page is there now: what the page before was asked about its closing no longer counts.
  contents.on('did-navigate', () => { const owner = BrowserWindow.fromWebContents(contents); if (owner && closing.delete(owner)) pageAnswered(owner) })
  contents.setWindowOpenHandler(({ url }) => {
    if (ownAddress(url)) return { action: 'allow', overrideBrowserWindowOptions: { width: 1100, height: 800, icon: program.logo, webPreferences: secure } }
    openOutside(url)
    return { action: 'deny' }
  })
  const stay = (event: Electron.Event, url: string) => { if (!ownAddress(url)) { event.preventDefault(); openOutside(url) } }
  contents.on('will-navigate', (event) => stay(event, event.url))
  contents.on('will-redirect', (event) => stay(event, event.url))
  // A frame inside a page shows nothing from another address either.
  contents.on('will-frame-navigate', (event) => { if (!event.isMainFrame && !ownAddress(event.url) && !/^(about|blob|data):/i.test(event.url)) event.preventDefault() })
}

function openWindow() {
  const { maximized, ...bounds } = savedBounds()
  const made = new BrowserWindow({ width: 1400, height: 900, minWidth: 380, minHeight: 400, ...bounds, show: false, title: product.title, icon: program.logo, backgroundColor: '#ffffff', webPreferences: { ...secure, ...team.pagePreferences() } })
  window = made
  mayClose = false
  if (maximized) made.maximize()
  made.once('ready-to-show', () => { closeSplash(); made.show() })
  made.on('close', (event) => {
    try { writeFileSync(places.window, JSON.stringify({ ...made.getNormalBounds(), maximized: made.isMaximized() })) } catch { /* only the window's size */ }
    if (state === 'closing' || state === 'starting') return
    // A backup or a restore ends first. The window goes out of sight, and the program ends when the work is done and told.
    if (state === 'working') { event.preventDefault(); made.hide(); quitAfterWork = true; return }
    // The windows that a page opened close first: each may hold typing that is not saved, and asks.
    const others = openedByPages()
    if (others.length > 0) { event.preventDefault(); mainCloses = true; for (const one of others) one.close(); return }
    // The page has not answered to the last closing yet. A second one would close the window at once, and typing with it: so the page gets some seconds more, then the person decides.
    if (closing.has(made)) { event.preventDefault(); closingReachesPage(made); return }
    // The main computer of a team works on for the others: its window only goes out of sight, with everything in it.
    if (!mayClose && team.staysForOthers()) { event.preventDefault(); team.stayAsIcon(made); return }
    // From here on the page decides: one with typing that is not saved asks the person (see `leaveUnsaved`).
    if (!product.staysWhileBusy || mayClose) { closingReachesPage(made); return }
    // Whether data is loading is asked now, not taken from the last look some seconds ago. The window stays where it is until the answer is there.
    event.preventDefault()
    void health().then((now) => {
      // no answer from a server that has ended, or while the person is told that it does not answer: then nothing is known to load any more
      if (now || offering || !server.running || postgres.gone()) busy = now?.busy === true
      if (state !== 'open' || made.isDestroyed()) return
      if (busy) stayAsIcon()
      else { mayClose = true; made.close() }
    })
  })
  made.on('closed', () => { window = null; if (state === 'open') app.quit() })
  void made.loadURL(`${address}${opensWith}`)
}

function stayAsIcon() {
  window?.hide()
  if (!tray) {
    tray = new Tray(nativeImage.createFromPath(program.logo).resize({ width: 16, height: 16 }))
    tray.setToolTip(`${product.title}: loading data`)
    tray.setContextMenu(Menu.buildFromTemplate([{ label: `Open ${product.title}`, click: showWindow }, { type: 'separator' }, { label: 'Quit', click: () => app.quit() }]))
    tray.on('click', showWindow)
  }
  if (toldAboutIcon) return
  toldAboutIcon = true
  const where = mac ? 'in the menu bar at the top of the screen' : 'beside the clock. Windows may hide it: then click the small arrow there'
  void ask({
    type: 'info', message: `${product.title} goes on loading data`,
    detail: `Its window is closed, and it works on as a small icon ${where}. Click the icon to open the window again or to quit. ${product.title} ends by itself when the work is done.`,
    buttons: ['OK', 'Quit now'], defaultId: 0, cancelId: 0,
  }).then((response) => { if (response === 1) app.quit() })
}
function removeTray() { tray?.destroy(); tray = null }

/**
 * Looks every few seconds whether data is loading: the computer stays awake for that long, and a hidden program ends after it.
 * The same look notices a server or a database that has ended or answers no more, which no page could repair.
 */
async function watchBusy() {
  let unanswered = 0
  for (;;) {
    await wait(5000)
    if (state === 'closing') return
    if (state !== 'open') { unanswered = 0; continue }
    const now = await health()
    if (stateNow() !== 'open') continue
    if (!now) {
      unanswered += 1
      // Ended: said after the second look. Only silent: a server at heavy work may take its time, so that is said after about two minutes.
      const ended = !server.running || postgres.gone()
      if (unanswered >= (ended ? 2 : 12)) { unanswered = 0; offerNewStart(ended) }
      continue
    }
    unanswered = 0
    busy = now.busy === true
    team.seen(now)
    if (busy && awake === null) awake = powerSaveBlocker.start('prevent-app-suspension')
    if (!busy && awake !== null) { powerSaveBlocker.stop(awake); awake = null }
    if (!busy && tray && !window?.isVisible()) {
      new Notification({ title: product.title, body: now.problem ?? 'The work is done.', icon: program.logo }).show()
      app.quit()
    }
  }
}

/** The start that is going on now or was the last one; quitting waits for its end. */
let starting: Promise<void> = Promise.resolve()
function startAll(): Promise<void> {
  starting = startNow()
  return starting
}

async function startNow() {
  if (!(await server.clearPort())) {
    const copy = await health()
    const other = copy ? null : await programOnPort()
    // The server of a copy whose window is gone counts as a copy too, also when it answers no more.
    throw new Error(copy?.app === product.name || (other && sameFile(other.file, program.node))
      ? `Another copy of ${product.title} already runs on this computer, or a connection to your own server is open. Close it, then start ${product.title} again. If you see no window of it, restart the computer.`
      : `${other ? `The program "${other.name}"` : 'Another program'} uses the address that ${product.title} needs (port ${product.port}). Close that program, then start ${product.title} again.`)
  }
  // A change between the person's own data and a team's was cut off before what the pages kept was deleted. It goes before anything is shown.
  if (mustForget(places.forget)) {
    try { await forgetPages(places.forget) } catch (error) { throw new Error(`${NOT_FORGOTTEN} (${errorText(error)})`, { cause: error }) }
  }
  // A program that joined a team shows the team's data: a small door to the team's main computer runs in the place of database and server.
  if (team.joined()) { await postgres.stop().catch(() => {}); await server.join(places.joined); return }
  databaseUrl = await postgres.start()
  await server.start(databaseUrl, printer!.url)
  void tellAside()
}

let tellingAside = false
/** A database was put aside, now or at an earlier start that did not get this far: the person learns where it is. */
async function tellAside() {
  const all = postgres.aside()
  if (all.length === 0 || tellingAside) return
  tellingAside = true
  const folders = all.map(({ folder }) => folder).join('\n')
  if (all.some(({ damaged }) => damaged)) await say('The database could not be read', `${product.title} starts with an empty database. Nothing was deleted: what was there is now in the folder\n${folders}\n\nIf you have a backup, restore it now: File, Restore.`, 'error')
  else await say('The database was put aside', `Nothing was deleted: it is in the folder\n${folders}\n\nRestore your last backup now: File, Restore.`)
  postgres.asideTold()
  tellingAside = false
}

async function stopAll() {
  await server.stop()
  await postgres.stop()
}

postgres.onRepair = () => { if (state === 'starting' || state === 'working') showSplash('Repairing the database after it was cut off. This can take some minutes…') }

function lastVersion(): string | null {
  try { const { version } = JSON.parse(readFileSync(places.version, 'utf8')) as { version?: unknown }; return typeof version === 'string' ? version : null } catch { return null }
}

const EMPTY = 'Start with an empty database', RESTORE = 'Restore a backup…', NEWEST = 'Get the newest version'
const LEAVE_TEAM = 'Leave the team'
/** Pages of a team and the person's own have the same address in this program, so what the ones kept is never there for the others. */
const NOT_FORGOTTEN = `What the pages of ${product.title} kept on this computer could not be deleted, so it does not start: a page of a team could otherwise run with your own data. Start ${product.title} again. It deletes first, and shows a page only then.`

/**
 * The start did not work, and nothing runs. The person may close. When the data itself may be in the way (the database does not
 * start, or the server does not start with it), there are ways on: an empty database, with the old one put aside (it comes back when
 * that start does not work either); a backup right
 * away, in a program that restores without its server running; and the download page, because a newer version may have the repair.
 * True: the program runs now.
 */
async function startFailed(first: unknown): Promise<boolean> {
  let error = first, emptyTried = false
  for (;;) {
    closeSplash()
    const why = error instanceof ServerDown ? error.why : null
    const dataInTheWay = !team.joined() && (error instanceof DatabaseDown || why === 'unknown') && existsSync(path.join(places.database, 'PG_VERSION'))
    const hints = [
      ...(dataInTheWay && !emptyTried ? [[EMPTY, `"${EMPTY}" puts the database aside (nothing is deleted) and starts with an empty one. Then restore your last backup with File, Restore.`]] : []),
      ...(dataInTheWay && product.backup === 'command' ? [[RESTORE, `"${RESTORE}" puts a backup of yours in the place of the data right away.`]] : []),
      ...(why === 'unknown' ? [[NEWEST, `"${NEWEST}" opens the download page: a newer version may have the repair.`]] : []),
      ...(why === 'newer' ? [[NEWEST, '']] : []),
      ...(team.joined() ? [[LEAVE_TEAM, `"${LEAVE_TEAM}" lets ${product.title} work for you alone again, with what you entered on this computer before you joined. To come back to the team, join again with a text from your admin.`]] : []),
    ] as [string, string][]
    const buttons = ['Close', ...hints.map(([button]) => button)]
    const advice = hints.map(([, text]) => text).filter(Boolean)
    const aside = postgres.aside().map(({ folder }) => folder).join('\n')
    const chosen = buttons[await ask({
      type: 'error', message: `${product.title} could not start`,
      detail: `${errorText(error)}${diskText()}${aside ? `\n\nYour database was put aside. Nothing was deleted: it is in the folder\n${aside}` : ''}${advice.length ? `\n\nIf it does not start any more: ${advice.join('\n\n')}` : ''}`,
      buttons, defaultId: 0, cancelId: 0,
    })]
    if (chosen === NEWEST) { openOutside(`${product.repository}/releases/latest`); return false }
    if (chosen === EMPTY) {
      showSplash('Starting…')
      let putAside = ''
      try {
        await postgres.stop().catch(() => {})
        putAside = await postgres.putAside()
        emptyTried = true
        await startAll()
        return true
      } catch (again) {
        error = again
        // Not while the program closes: the next start then tells where the database is.
        try { await stopAll(); if (putAside && stateNow() !== 'closing') await postgres.putBack(putAside) } catch { /* it stays aside, and the next message says where */ }
      }
    } else if (chosen === RESTORE) {
      if (await restoreAtStart()) return true
      if (stateNow() === 'closing') return false
    } else if (chosen === LEAVE_TEAM) {
      showSplash('Starting…')
      try {
        // Nothing runs. What the pages of the team kept goes before the person's own data is shown.
        const went = await changeWhose(places.forget, async () => {}, () => team.forgetTeam())
        if (!went.done) throw went.why
        menu()
        await startAll()
        return true
      } catch (again) {
        await stopAll().catch(() => {})
        error = again
      }
    } else return false
  }
}

async function begin() {
  mkdirSync(places.logs, { recursive: true })
  trimLog(places.messages, 1_000_000)
  showSplash('Starting…')
  const last = lastVersion()
  if (last && isNewer(last, app.getVersion())) {
    closeSplash()
    const response = await ask({
      type: 'error', message: `This is an older version of ${product.title}`,
      detail: `Your data was last used with version ${last}. This is version ${app.getVersion()}, which may not read it correctly, so it does not start. Install the newest version.`,
      buttons: ['Open the download page', 'Close'], defaultId: 0, cancelId: 1,
    })
    if (response === 0) openOutside(`${product.repository}/releases/latest`)
    state = 'closing'
    app.exit(1)
    return
  }
  let cutOff = false
  try {
    // A restore that was cut off in the middle: its own database may still run, and the old data comes back.
    await besideDatabase.stop().catch(() => {})
    cutOff = await tidyAfterRestore(places)
    // Written down before anything starts. A newer version may change the data at its first start; if that start fails half-way,
    // an older version must still learn that the data is no longer its own.
    if (last !== app.getVersion()) try { writeFileSync(places.version, JSON.stringify({ version: app.getVersion() })) } catch { /* asked again at the next start */ }
    printer = await startPrinter(server.token)
    await startAll()
  } catch (error) {
    if (state === 'closing') return
    await stopAll().catch(() => {})
    if (!(await startFailed(error))) {
      state = 'closing'
      app.exit(1)
      return
    }
  }
  if (stateNow() === 'closing') return
  state = 'open'
  openWindow()
  if (cutOff) void say('The restore was cut off', 'Your data is as it was before. If you still want what the backup holds, restore it again: File, Restore.')
  void watchBusy()
}

/**
 * The server or the database has ended by itself, or the server answers no more. The person may start both again.
 * The pages are then shown anew, so what was typed and not saved is lost, and the question says so.
 */
function offerNewStart(ended: boolean) {
  if (state !== 'open' || offering) return
  // The program stays "open" while the message is there: closing the window, quitting and switching the computer off go on as ever.
  offering = true
  void (async () => {
    const lost = 'What you saved is safe. What you typed and did not save yet is lost when it starts again.'
    // On a Mac only a message that belongs to a window holds nothing up.
    const here = process.platform === 'darwin' && window && !window.isDestroyed() && window.isVisible() ? window : null
    const response = await (here ? (options: MessageBoxOptions) => askAt(here, options) : askHere)(ended
      ? { type: 'error', message: `${product.title} stopped unexpectedly`, detail: `${lost} If this happens often, restore your last backup. (For whoever helps: the logs are in ${places.logs}.)`, buttons: ['Start again', 'Quit'], defaultId: 0, cancelId: 1 }
      : { type: 'warning', message: `${product.title} does not answer`, detail: `It may only be busy: then wait. If its pages stay empty or show an error, start it again. ${lost}`, buttons: ['Start again', 'Wait'], defaultId: 1, cancelId: 1 })
    offering = false
    // Meanwhile the program closes, or a backup or a restore began, which starts everything anew itself.
    if (stateNow() !== 'open') return
    if (response === 1) { if (ended) app.quit(); return }
    state = 'working'
    await again('Starting again…')
  })()
}
server.onCrash = () => offerNewStart(true)

/**
 * Shows the first page anew in a window. This is the program's own doing after a backup, a restore or a new start: a page that
 * holds typing does not hold it up. False: the page did not come, also at the second try.
 */
async function firstPage(made: BrowserWindow): Promise<boolean> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (made.isDestroyed()) return false
    leaving = made.webContents
    try { await made.loadURL(`${address}/`); return true } catch { await wait(500) } finally { leaving = null }
  }
  return false
}

/** The other windows show the state from before, and what is saved in them could put it back. They close; the person was told that typing is lost. */
function closeOtherWindows() { for (const one of openedByPages()) one.destroy() }

/** Shows the pages again after a pause, and starts database and server first if they don't run. Gives false when that did not work (the program then quits). */
async function again(text: string): Promise<boolean> {
  showSplash(text)
  closeOtherWindows()
  try {
    if (!server.running || (await health())?.app !== product.name) { await stopAll(); await startAll() }
    state = 'open'
    // A page that did not come is no failed start while the server answers: the window then shows what it has, and View, Reload brings the page.
    if (window && !(await firstPage(window)) && (await health())?.app !== product.name) throw new Error(`${product.title} did not answer.`)
    if (window) { closeSplash(); showWindow() } else openWindow()
    return true
  } catch (error) {
    await stopAll().catch(() => {})
    closeSplash()
    await ask({ type: 'error', message: `${product.title} could not start`, detail: `${errorText(error)}${diskText()}`, buttons: ['Close'] })
    state = 'open'
    quitNow()
    return false
  }
}

/** Quits without closing the windows first, so that no page is asked: for the installer, the computer, and a start that did not work. */
function quitNow() {
  sure = true
  app.quit()
}

/** A backup or a restore is done and told. If the person closed the window meanwhile, the program ends now. */
function afterWork() {
  if (!quitAfterWork || state !== 'open') return
  quitAfterWork = false
  app.quit()
}

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const zipFilter = [{ name: 'ZIP file', extensions: ['zip'] }]
const serverError = async (answer: Response, fallback: string) => new Error((await answer.json().catch(() => null) as { error?: string } | null)?.error ?? fallback)

/** Shows on the program's button in the taskbar that it works. Not on a Mac: there the call never comes back on some computers with Intel (macOS 26, Electron 45). */
const busyMark = (on: boolean) => { if (process.platform !== 'darwin') window?.setProgressBar(on ? 2 : -1) }

async function backUp() {
  if (state !== 'open') return
  const { filePath } = await dialog.showSaveDialog({ title: 'Back up', defaultPath: path.join(app.getPath('documents'), `${product.name}-backup-${today()}.zip`), filters: zipFilter })
  if (!filePath || stateNow() !== 'open') return
  // From here to the end nothing else begins, and closing the window or quitting waits.
  state = 'working'
  // The pages stay as they are, with what is typed in them.
  try {
    if (product.backup === 'server') {
      const part = `${filePath}.part`
      let complete = false
      try {
        const answer = await fetch(`${address}/api/backup`)
        if (!answer.ok || !answer.body) throw await serverError(answer, 'The backup could not be made.')
        await pipeline(Readable.fromWeb(answer.body as import('node:stream/web').ReadableStream), createWriteStream(part, { mode: 0o600, flush: true }))
        complete = true
        await rename(part, filePath)
      } catch (error) {
        if (!complete) rmSync(part, { force: true })
        throw complete ? new Error(`The backup is complete, but it could not get its name, because another program is using "${filePath}". It is here: ${part}`, { cause: error }) : error
      } finally {
        state = 'open'
      }
    } else {
      busyMark(true)
      const told = setTimeout(() => new Notification({ title: product.title, body: 'The backup is being made. You can go on working.', icon: program.logo }).show(), 3000)
      try {
        if (postgres.gone()) throw new Error(`The database has stopped. Start ${product.title} again, then make the backup.`)
        await backupCommand('backup', filePath, { program, server: places.server, databaseUrl, logs: places.logs })
      } finally {
        clearTimeout(told)
        busyMark(false)
        state = 'open'
      }
    }
    await say('The backup is ready', `${filePath}\n\n${product.backupHolds} ${product.backup === 'command' ? 'It can be restored on Windows, on a Mac and on a server. Whoever has this file can read everything in it, so keep' : 'Keep'} it in a safe place.`)
  } catch (error) {
    await say('The backup could not be made', errorText(error), 'error')
  }
  afterWork()
}

/** A backup the server reads whole is small; anything larger is not one. */
const SERVER_BACKUP_LIMIT = 200_000_000

/** Asked before every restore. The pages are shown anew afterwards, so the typing in them goes too. */
const replaceQuestion = (): MessageBoxOptions => ({
  type: 'warning', message: 'Replace what is in the program now?',
  detail: 'Everything you entered is replaced by what the backup holds. What you typed and did not save yet is lost too.\n\nRestore only a backup that you made yourself. A backup file from somebody else can do harm to your computer.',
  buttons: ['Restore', 'Cancel'], defaultId: 1, cancelId: 1,
})
const chooseBackup = async () => (await dialog.showOpenDialog({ title: 'Restore a backup', properties: ['openFile'], filters: zipFilter })).filePaths[0]
/** Why a file can't be restored here, told to the person. True: it can, as far as its note about itself says. */
async function restorable(file: string): Promise<boolean> {
  const why = refusal(await readManifest(file), product.name, product.title, app.getVersion())
  if (why) await say('This backup can\'t be restored', why, 'error')
  return !why
}

async function restore() {
  if (state !== 'open') return
  const file = await chooseBackup()
  if (!file || stateNow() !== 'open') return
  if (product.backup === 'command' && !(await restorable(file))) return
  const response = await ask(replaceQuestion())
  if (response !== 0 || stateNow() !== 'open') return
  // From here to the end nothing else begins, and closing the window or quitting waits.
  state = 'working'
  try {
    if (product.backup === 'server') await restoreByServer(file)
    else await restoreFolder(file)
    await say('The backup is restored')
  } catch (error) {
    if (stateNow() === 'closing') return
    await say('The backup could not be restored', errorText(error), 'error')
  }
  afterWork()
}

async function restoreByServer(file: string) {
  try {
    if (statSync(file).size > SERVER_BACKUP_LIMIT) throw new Error(`This file is too large to be a backup of ${product.title}.\n\nYour data is as it was before.`)
    let answer: Response
    try {
      answer = await fetch(`${address}/api/restore`, { method: 'POST', headers: { 'content-type': 'application/zip' }, body: await openAsBlob(file) })
    } catch (error) {
      if (codeOf(error)) throw error
      throw new Error(`${product.title} did not answer during the restore. Look whether your data is still right. If it is not, restore the backup again.`, { cause: error })
    }
    if (!answer.ok) throw new Error(`${(await serverError(answer, 'The backup could not be restored.')).message}\n\nYour data is as it was before.`)
    // The data is replaced. The pages are shown anew; if one does not come, the restore has worked all the same.
    closeOtherWindows()
    if (window) await firstPage(window)
  } finally {
    if (stateNow() === 'working') state = 'open'
  }
}

/** Makes the data that a backup holds, whole and checked, in the folder beside the present data. */
async function makeBeside(file: string) {
  if ((await readManifest(file))?.format === OLD_FORMAT) await unpack(file, besidePlaces.folder)
  else {
    rmSync(besidePlaces.folder, { recursive: true, force: true })
    mkdirSync(besidePlaces.folder, { recursive: true })
    try {
      await backupCommand('restore', file, { program, server: besidePlaces.server, databaseUrl: await besideDatabase.start(), logs: places.logs })
    } finally {
      await besideDatabase.stop()
    }
  }
  keepOwnSettings(places, besidePlaces.folder)
}

/**
 * Puts a backup in the place of the data and starts with it; database and server are stopped before the places change. A backup that does not
 * start gives way to the data from before. Null: it worked. Else the reason, and the data is as it was before, with nothing running.
 * When the data from before could not be put back yet, the person is told and the program ends: it comes back at the next start.
 */
async function swapData(file: string): Promise<{ why: unknown } | null> {
  let swapped = false
  try {
    await makeBeside(file)
    await stopAll()
    swapped = true
    await putInPlace(places, besidePlaces.folder)
    // A database that was put aside before was named in the message that led here, and what starts now is not empty.
    postgres.asideTold()
    await startAll()
    await keepNew(places)
    return null
  } catch (error) {
    try { rmSync(besidePlaces.folder, { recursive: true, force: true }) } catch { /* the next start deletes it */ }
    if (swapped) {
      try {
        await stopAll()
        await backToOld(places)
      } catch (stuck) {
        // The old data is still beside the new one and comes back at the next start. Starting now could hide that.
        closeSplash()
        await ask({ type: 'error', message: 'The backup could not be restored', detail: `${errorText(error)}\n\nYour data from before is safe, but it could not be put back yet: ${errorText(stuck)}\n\nRestart the computer, then start ${product.title} again. Your data comes back then.`, buttons: ['Quit'] })
        state = 'closing'
        await stopAll().catch(() => {})
        printer?.close()
        app.exit(1)
        throw error
      }
    }
    return { why: error }
  }
}

async function restoreFolder(file: string) {
  closeOtherWindows()
  window?.hide()
  showSplash('Restoring the backup…')
  const failed = await swapData(file)
  await again('Starting again…')
  if (failed) throw new Error(`${errorText(failed.why)}\n\nYour data is as it was before.`, { cause: failed.why })
}

/** A restore offered when the start did not work: nothing runs, and no window is open. True: the program runs now, with what the backup holds. */
async function restoreAtStart(): Promise<boolean> {
  const file = await chooseBackup()
  if (!file || !(await restorable(file)) || await ask(replaceQuestion()) !== 0) return false
  showSplash('Restoring the backup…')
  let failed: { why: unknown } | null
  try { failed = await swapData(file) } catch { return false }
  if (!failed) { void say('The backup is restored'); return true }
  closeSplash()
  await say('The backup could not be restored', `${errorText(failed.why)}\n\nYour data is as it was before.`, 'error')
  return false
}

/** The first page of the window that opens next. After joining with an invitation it is the page where the person chooses a password. */
let opensWith = '/'

/**
 * The program changes whose data it shows: its own, or a team's on the team's main computer. Everything stops and starts anew in a
 * new window. What the pages kept is deleted, the sign-in and every kept page above all, so that nothing of the one reaches the other.
 * `change` writes down whose data it is from now on; when it gives a page, that page opens first. True: it runs.
 */
async function changeRole(text: string, change: () => unknown, page = '/'): Promise<boolean> {
  if (state !== 'open') return false
  state = 'working'
  closeOtherWindows()
  const old = window
  if (old && !old.isDestroyed()) await new Promise<void>((done) => { old.once('closed', () => done()); old.destroy() })
  showSplash(text)
  let went: Changed<unknown>
  try {
    went = await changeWhose(places.forget, stopAll, change)
  } catch (error) {
    // Nothing starts with what the pages of the other kept. The mark stays on the disk, and the next start deletes first.
    await stopAll().catch(() => {})
    closeSplash()
    await ask({ type: 'error', message: `${product.title} has to start again`, detail: `${NOT_FORGOTTEN}\n\n${errorText(error)}`, buttons: ['Close'] })
    state = 'open'
    quitNow()
    return false
  }
  if (!went.done) { closeSplash(); await say('That did not work', errorText(went.why), 'error') }
  if (stateNow() === 'closing') return false
  menu()
  opensWith = !went.done ? '/' : typeof went.result === 'string' ? went.result : page
  const runs = await again(text)
  opensWith = '/'
  return runs
}

/** Shows one page of the program in the main window. */
function showPage(page: string) {
  if (window && !window.isDestroyed()) void window.loadURL(`${address}${page}`).catch(() => {})
}

function menu() {
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    {
      label: 'File',
      submenu: [
        // A program that joined a team has nothing of its own to back up: the team's data is on its main computer.
        ...team.fileItems([{ label: 'Back up…', click: () => void backUp() }, { label: 'Restore…', click: () => void restore() }, { type: 'separator' }]),
        { label: 'Open the data folder', click: () => void shell.openPath(places.folder) },
        ...(mac ? [{ role: 'close' } as MenuItemConstructorOptions] : [{ type: 'separator' }, { role: 'quit' }] as MenuItemConstructorOptions[]),
      ],
    },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ label: 'Reload', accelerator: 'CommandOrControl+R', click: reload }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
    {
      label: 'Help',
      submenu: [
        { label: 'Get the newest version', click: () => openOutside(`${product.repository}/releases/latest`) },
        { label: 'How to use it', click: () => openOutside(`${product.repository}#readme`) },
        { label: 'Licences', click: () => void shell.openPath(program.licences) },
        ...team.helpItems(),
        ...(mac ? [] : [{ type: 'separator' }, { label: `About ${product.title}`, click: () => void say(`${product.title} ${app.getVersion()}`, `Free and open source.\n${product.repository}`) }] as MenuItemConstructorOptions[]),
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

/**
 * Signing out of Windows, restarting or switching off raises no "before-quit" on Windows. So each window listens itself:
 * the question "may the session end?" is answered with "not yet" and starts the clean quit; Windows goes on as soon as the program is gone.
 * Windows waits like that only for a program with a window on the screen, and ends one without a window at once when it says
 * "not yet". So a program that is only an icon says nothing to the question. In both cases, when Windows tells that the session
 * ends now, the database is stopped in the last seconds that are left, and the program ends.
 */
function watchSessionEnd(made: BrowserWindow) {
  if (!windows) return
  made.on('query-session-end', (event) => {
    if (!BrowserWindow.getAllWindows().some((one) => !one.isDestroyed() && one.isVisible())) return
    event.preventDefault()
    // The windows stay on the screen until the program is gone. No page is asked: Windows gives no time for a question.
    windowStays = true
    quitNow()
  })
  made.on('session-end', () => {
    // Nothing starts again in these seconds, and nothing of the program stays behind.
    state = 'closing'
    endCommand()
    if (!databaseStopped) postgres.stopAtOnce()
    databaseStopped = true
    besideDatabase.stopAtOnce()
    server.endAtOnce()
    app.exit(0)
  })
}

/** A Mac started from the disk image or the Downloads folder runs the program from a place that changes at each start. So it offers once to move itself. */
async function offerApplicationsFolder() {
  if (!mac || !app.isPackaged || ownDataFolder || app.isInApplicationsFolder()) return
  // Asked once for each version: a newer one is opened from its own disk image, and would run beside the older one in the Applications folder.
  const asked = path.join(places.folder, 'asked-to-move'), version = app.getVersion()
  try { if (readFileSync(asked, 'utf8') === version) return } catch { /* not asked yet */ }
  try { mkdirSync(places.folder, { recursive: true }); writeFileSync(asked, version) } catch { /* it asks again next time */ }
  const response = await ask({ type: 'question', message: `Move ${product.title} into the Applications folder?`, detail: `${product.title} works best from the Applications folder. Started from the downloaded disk image, it can lose its connections after a restart.`, buttons: ['Move to Applications', 'Not now'], defaultId: 0, cancelId: 1 })
  if (response !== 0) return
  try { app.moveToApplicationsFolder() } catch (error) { await say(`${product.title} could not be moved`, `Drag it into the Applications folder yourself. (${errorText(error)})`, 'error') }
}

/** Where the open copy writes down that it has noticed a second start. */
const answerFile = path.join(places.folder, 'answer.json')
interface Answer { token: string; closing: boolean }
const readAnswer = (): Answer | null => { try { return JSON.parse(readFileSync(answerFile, 'utf8')) as Answer } catch { return null } }

/**
 * One copy at a time. 'first': this is the only copy. 'answered': another copy is open and has come to the front.
 * 'silent': another copy holds the place but does not answer. A copy that has just crashed may need some seconds until it is gone,
 * and one that is closing gets the time to finish; then this one starts.
 * A Mac takes a program that waited here for some seconds for one that hangs, and never lets it open a window. So there it starts itself anew
 * as soon as the place is free. (Chromium itself ends a copy that has not answered for 20 seconds, and this call stands still until then.)
 */
async function firstCopy(): Promise<'first' | 'answered' | 'silent'> {
  const token = randomBytes(8).toString('hex')
  const began = Date.now(), longest = began + 240_000
  for (let until = Date.now() + 10_000; ;) {
    if (app.requestSingleInstanceLock({ token })) {
      if (mac && Date.now() - began > 3000) { app.relaunch(); app.exit(0) }
      return 'first'
    }
    await wait(400)
    const answer = readAnswer()
    if (answer?.token === token) {
      if (!answer.closing) return 'answered'
      until = Math.min(longest, Date.now() + 10_000)
    }
    if (Date.now() > until) return 'silent'
    await wait(1600)
  }
}

let copy: 'first' | 'answered' | 'silent' = 'first'
if (quitting) {
  // Asks the open program to quit, and ends when it is gone. A clean stop of server and database may take up to three minutes.
  void (async () => {
    for (let i = 0; !nothingOpen && i < 240 && !app.requestSingleInstanceLock(); i++) await wait(1000)
    app.exit(0)
  })()
} else if (folderRefused) {
  const message = `${product.title} can't open its data folder`
  const detail = `"${givenDataFolder}" is not there, or nothing may be written there. If it is on another drive, connect that drive, then start ${product.title} again. Nothing was changed.\n\nThe folder is named in the shortcut or the command that started the program, after --user-data-dir.`
  // There is no folder to write this message down in, so it goes to whoever started the program too.
  console.error(`${message}\n${detail}`)
  // Not awaited here: Electron is "ready" only when this file has run to its end.
  void app.whenReady().then(() => dialog.showMessageBox({ type: 'error', title: product.title, message, detail, buttons: ['Close'] })).finally(() => app.exit(1))
} else if ((copy = await firstCopy()) === 'first') {
  app.on('second-instance', (_event, argv, _folder, data) => {
    if (argv.includes(QUIT)) { quitNow(); return }
    const token = (data as { token?: unknown } | null)?.token
    if (typeof token === 'string') try { writeFileSync(answerFile, JSON.stringify({ token, closing: state === 'closing' } satisfies Answer)) } catch { /* the other copy then says that this one does not answer */ }
    showWindow()
  })
  app.on('activate', showWindow)
  app.on('window-all-closed', () => { /* the window's own 'closed' decides */ })
  app.on('web-contents-created', (_event, contents) => guard(contents))
  app.on('browser-window-created', (_event, made) => {
    watchSessionEnd(made)
    // For the windows that a page opened: their closing reaches the page, and the main window may be waiting for the last of them.
    made.on('close', (event) => { if (made === window || made === splash || state === 'closing') return; if (closing.has(made)) event.preventDefault(); closingReachesPage(made) })
    made.on('closed', () => {
      pageAnswered(made)
      if (made === window || made === splash || !mainCloses || openedByPages(made).length > 0) return
      mainCloses = false
      setImmediate(() => { if (window && !window.isDestroyed()) window.close() })
    })
  })
  app.on('before-quit', (event) => {
    // Every further "quit" while the clean stop runs (the installer asks once a second) waits for it too: the stop ends with app.exit.
    event.preventDefault()
    if (state === 'closing') return
    // A backup or a restore ends first.
    if (state !== 'open' && state !== 'starting') { setTimeout(() => app.quit(), 1000); return }
    // When the person quits, the windows close first: a page with typing that is not saved asks, and "Keep typing" keeps the program open.
    // The main window's closing ends the program, so this quit comes back here without a window.
    // On the main computer of a team the others would have to wait: the person is asked first.
    if (!sure && state === 'open' && !team.mayQuit(() => app.quit())) return
    if (!sure && state === 'open' && window && !window.isDestroyed()) { mayClose = true; window.close(); return }
    state = 'closing'
    questions.abort()
    removeTray()
    if (!windowStays) { closeSplash(); window?.hide() }
    if (awake !== null) powerSaveBlocker.stop(awake)
    team.end()
    session.defaultSession.flushStorageData()
    void server.stop().then(() => starting).catch(() => {}).then(stopAll).then(() => { databaseStopped = true }).catch(() => {}).then(() => { printer?.close(); app.exit(0) })
  })
  void app.whenReady().then(async () => {
    // What a page may do beyond showing itself: copy text, and fill the screen. The same rule answers a page that asks for it and one that only asks whether it may.
    const allowed = new Set(['clipboard-sanitized-write', 'fullscreen'])
    const permitted = (url: string, permission: string) => ownAddress(url) && allowed.has(permission)
    session.defaultSession.setPermissionRequestHandler((contents, permission, answer) => answer(permitted(contents.getURL(), permission)))
    session.defaultSession.setPermissionCheckHandler((contents, permission, origin) => permitted(contents?.getURL() || origin, permission))
    // A Mac that restarts or switches off waits until the program has stopped in the clean way.
    if (mac) (powerMonitor as unknown as { on(name: 'shutdown', listener: (event: Electron.Event) => void): void }).on('shutdown', (event) => { event.preventDefault(); quitNow() })
    team.begin()
    menu()
    await offerApplicationsFolder()
    return begin()
  }).catch((error: unknown) => { dialog.showErrorBox(product.title, errorText(error)); app.exit(1) })
} else if (copy === 'answered') {
  app.exit(0)
} else {
  // The first copy holds on to its place but does not answer. (Not awaited here: Electron is "ready" only when this file has run to its end.)
  note(`${product.title} is already open, but it does not answer`)
  void app.whenReady().then(() => dialog.showMessageBox({ type: 'warning', title: product.title, message: `${product.title} is already open, but it does not answer`, detail: `Wait a moment and try again. If it stays like this, restart the computer.`, buttons: ['OK'] })).finally(() => app.exit(0))
}
