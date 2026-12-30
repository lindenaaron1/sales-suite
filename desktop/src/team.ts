// The window program's part of a team in one office. On the main computer: the window that stays as an icon while
// others work, the question before quitting, staying awake, and help for an admin who can't sign in any more.
// On every other computer: joining with the text an admin sent, and leaving again.
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, powerMonitor, powerSaveBlocker, session, Tray, type MenuItemConstructorOptions, type MessageBoxOptions } from 'electron'
import { existsSync, rmSync } from 'node:fs'
import path from 'node:path'
import { product } from './product.js'
import { serverEnvironment } from './server.js'
import { adminsIn, hasJoined, isMainComputer, onceIn, quitQuestion, readJoinText, runCommand, sentencesOf, shownName, staysAwake, textIn, TYPED_IS_LOST, versionNotice, type TeamHealth } from './team-words.js'

/** What the rest of the window program lends to this part. */
export interface TeamHost {
  /** Where the program's parts are. */
  program: { node: string; server: string; logo: string }
  /** The file that says which team this program has joined, and the folder for the server's own files. */
  joinedFile: string
  serverFolder: string
  address: string
  window(): BrowserWindow | null
  showWindow(): void
  isOpen(): boolean
  ask(options: MessageBoxOptions): Promise<number>
  say(message: string, detail?: string, type?: 'info' | 'error'): Promise<number>
  openOutside(url: string): void
  ownAddress(url: string): boolean
  /** How the program's own database is reached while it runs. SECRET. */
  databaseUrl(): string
  /**
   * Stops everything, does `change`, deletes what the pages kept, and starts again with whose data then counts. True: it runs.
   * `change` may take a moment. When it gives a page, that page opens first. When it throws, nothing changes, and the person is told its words.
   */
  changeRole(text: string, change: () => unknown, page?: string): Promise<boolean>
  /** Shows a page of the program in the main window. */
  showPage(page: string): void
}

const PICK_FOLDER = 'sales-suite:pick-folder', JOIN_TEAM = 'sales-suite:join-team'
const JOIN = 'Join a team…', LEAVE = 'Leave the team…', NEW_TEXT = 'New text from the admin…', NO_SIGN_IN = "An admin can't sign in…"

export function teamPart(host: TeamHost) {
  /** The last answer of the program's server, or of the door to the main computer. */
  let last: TeamHealth | null = null
  let awake: number | null = null
  let icon: Tray | null = null
  let toldAboutIcon = false
  let toldAboutVersion = false
  /** Until when the person's "yes, quit" holds. A page with typing may still say no; then the question comes again next time. */
  let quitAgreedUntil = 0
  let asking = false

  const joined = (): boolean => hasJoined(host.joinedFile)
  const mac = process.platform === 'darwin'
  /** Only what the command needs: where it writes, and nothing of the database. */
  const commandEnv = (own: Record<string, string> = {}) => serverEnvironment(process.env, own)

  function setAwake(on: boolean) {
    if (on && awake === null) awake = powerSaveBlocker.start('prevent-app-suspension')
    if (!on && awake !== null) { powerSaveBlocker.stop(awake); awake = null }
  }
  const awakeNow = () => setAwake(staysAwake(last, powerMonitor.isOnBatteryPower()))

  function removeIcon() { icon?.destroy(); icon = null }

  /** The window of the main computer goes out of sight, and the program works on for the others. */
  function stayAsIcon(made: BrowserWindow) {
    made.hide()
    if (!icon) {
      icon = new Tray(nativeImage.createFromPath(host.program.logo).resize({ width: 16, height: 16 }))
      icon.setToolTip(`${product.title}: open for your team`)
      icon.setContextMenu(Menu.buildFromTemplate([{ label: `Open ${product.title}`, click: host.showWindow }, { type: 'separator' }, { label: 'Quit', click: () => app.quit() }]))
      icon.on('click', host.showWindow)
      made.once('show', removeIcon)
      made.once('closed', removeIcon)
    }
    if (toldAboutIcon) return
    toldAboutIcon = true
    const where = mac ? 'in the menu bar at the top of the screen' : 'beside the clock. Windows may hide it: then click the small arrow there'
    void host.ask({
      type: 'info', message: `${product.title} stays open for your team`,
      detail: `Its window is closed, and it works on as a small icon ${where}. The others in your team can go on working as long as this computer is on and awake. Click the icon to open the window again or to quit.`,
      buttons: ['OK'], defaultId: 0, cancelId: 0,
    })
  }

  /**
   * May the program quit now? On the main computer of a team the person is asked first, and false is the answer until they have said yes;
   * then `quit` is called once more.
   */
  function mayQuit(quit: () => void): boolean {
    const question = quitQuestion(last, product.title)
    if (!question || Date.now() < quitAgreedUntil) return true
    if (asking) return false
    asking = true
    void host.ask({ type: 'question', ...question, buttons: ['Quit', 'Keep it open'], defaultId: 1, cancelId: 1 }).then((response) => {
      asking = false
      if (response !== 0) return
      quitAgreedUntil = Date.now() + 60_000
      quit()
    })
    return false
  }

  /** Called with every answer to the look that the program takes every few seconds. */
  function seen(health: TeamHealth) {
    last = health
    awakeNow()
    // The team was turned off while the window was out of sight: nothing is left to stay open for.
    if (icon && !isMainComputer(health)) host.showWindow()
    const notice = toldAboutVersion ? null : versionNotice(health, app.getVersion(), product.title)
    if (notice) {
      toldAboutVersion = true
      void host.ask({ type: 'info', ...notice, buttons: ['Open the download page', 'Later'], defaultId: 0, cancelId: 1 }).then((response) => { if (response === 0) host.openOutside(`${product.repository}/releases/latest`) })
    }
  }

  /**
   * The text is read from where the person copied it to: no window of the program ever shows it, and no file keeps it.
   * Nothing is written down yet: the command only says which main computer the text names.
   */
  async function textFromThePerson(first: MessageBoxOptions): Promise<{ text: string; name: string } | null> {
    if (await host.ask(first) !== 0) return null
    for (;;) {
      const text = await clipboard.readText()
      const answer = await readJoinText(host.program, host.joinedFile, text, commandEnv(), true)
      if (answer.ok) return { text, name: shownName(answer.name) }
      if (!host.isOpen()) return null
      if (await host.ask({ type: 'warning', message: 'This text can\'t be used', detail: `${answer.message}\n\nCopy the whole text again, from "SalesSuiteTeam" to "end", then press "Try again".`, buttons: ['Try again', 'Cancel'], defaultId: 0, cancelId: 1 }) !== 0) return null
    }
  }

  /**
   * The name of the main computer is all a person can check a text by: one that a stranger sent in the admin's name would
   * show the stranger's pages. So it is asked, and "Cancel" is the answer of the Enter key.
   */
  const sureOf = async (name: string, message: string, button: string): Promise<boolean> => await host.ask({
    type: 'question', message,
    detail: `The text names "${name}" as the main computer of your team. If you don't know a computer of this name, press "Cancel" and ask your admin by phone or in person.\n\n${TYPED_IS_LOST}`,
    buttons: [button, 'Cancel'], defaultId: 1, cancelId: 1,
  }) === 0

  /**
   * Writes down which main computer this program belongs to, with the very text the person was asked about, and gives the
   * page that opens first. The text may hold an invitation that works once: it does not stay where the next paste would put it.
   */
  const use = (text: string) => async (): Promise<string> => {
    const answer = await readJoinText(host.program, host.joinedFile, text, commandEnv())
    if (!answer.ok) throw new Error(answer.message)
    if (await clipboard.readText() === text) clipboard.clear()
    return answer.once ? `/invitation#${answer.once}` : '/'
  }

  async function joinTeam() {
    if (!host.isOpen() || joined()) return
    if (isMainComputer(last)) {
      await host.say('This computer is the main computer of a team', 'It can\'t join another team while it holds the data of its own. To join another team, turn team mode off first: Settings, Office.')
      return
    }
    const answer = await textFromThePerson({
      type: 'question', message: 'Join a team',
      detail: `Your admin sent you a text that begins with "SalesSuiteTeam". Mark all of it and copy it. Then press "Join".\n\n${product.title} then shows the data of your team, which is on the team's main computer. What you entered on this computer so far stays here and comes back when you leave the team.`,
      buttons: ['Join', 'Cancel'], defaultId: 0, cancelId: 1,
    })
    if (!answer || !host.isOpen() || !(await sureOf(answer.name, `Join the team on the computer "${answer.name}"?`, 'Join')) || !host.isOpen()) return
    await host.changeRole('Joining your team…', use(answer.text))
  }

  async function newText() {
    if (!host.isOpen() || !joined()) return
    const answer = await textFromThePerson({
      type: 'question', message: 'A new text from your admin',
      detail: 'When the main computer of your team can\'t be found any more, or when you got a new invitation, your admin sends a new text. Mark all of it and copy it. Then press "Use it".',
      buttons: ['Use it', 'Cancel'], defaultId: 0, cancelId: 1,
    })
    if (!answer || !host.isOpen() || !(await sureOf(answer.name, `Connect to the computer "${answer.name}"?`, 'Connect')) || !host.isOpen()) return
    await host.changeRole('Connecting to your team…', use(answer.text))
  }

  async function leaveTeam() {
    if (!host.isOpen() || !joined()) return
    const response = await host.ask({
      type: 'question', message: 'Leave the team?',
      detail: `${product.title} then works for you alone again, with what you entered on this computer before you joined. Nothing changes for the team, and its data stays on its main computer. To come back, join again with a text from your admin.\n\n${TYPED_IS_LOST}`,
      buttons: ['Leave the team', 'Cancel'], defaultId: 1, cancelId: 1,
    })
    if (response !== 0 || !host.isOpen()) return
    // Signing out on the main computer, as far as it answers: the sign-in must not stay open there for somebody who is gone.
    const page = host.window()?.webContents
    if (page && host.ownAddress(page.getURL())) {
      const out = "fetch('/api/team/sign-out', { method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json', 'x-repeatable': '1' }, body: '{}' }).then(() => true, () => false)"
      await Promise.race([page.executeJavaScript(out).catch(() => false), new Promise((done) => setTimeout(done, 3000))])
    }
    await host.changeRole('Leaving the team…', () => rmSync(host.joinedFile, { force: true }))
  }

  /** The way out when a joined program does not start: the file goes, and the program starts with its own data. */
  function forgetTeam() { rmSync(host.joinedFile, { force: true }) }

  /**
   * An admin lost their password and their phone. On the main computer itself, and nowhere else, the server's own command
   * gives them a new sign-in. It runs beside the open program, on the same database.
   */
  async function adminCantSignIn() {
    if (!host.isOpen() || joined()) return
    const response = await host.ask({
      type: 'warning', message: 'Give an admin a new sign-in?',
      detail: 'For an admin of your team who has neither their password nor their phone with the authenticator any more. They are signed out everywhere, and their old password, authenticator and recovery codes stop working. They then choose a new password and set up the authenticator again.\n\nThis only works here, on the main computer of the team.',
      buttons: ['Go on', 'Cancel'], defaultId: 1, cancelId: 1,
    })
    if (response !== 0 || !host.isOpen()) return
    const run = (words: string[]) => runCommand(host.program.node, ['--use-system-ca', host.program.server, 'reset-admin', ...words], { cwd: host.serverFolder, env: commandEnv({ DATABASE_URL: host.databaseUrl(), DATA_FOLDER: host.serverFolder }), limit: 120_000 })
    try {
      let said = await run([])
      const admins = said.code === 0 ? [] : adminsIn(said.err)
      if (admins.length > 0) {
        // More than one admin: the person says which. A box has room for a few; a larger team has other admins who can help.
        const some = admins.slice(0, 4)
        const chosen = await host.ask({ type: 'question', message: 'Which admin?', detail: admins.length > some.length ? `Your team has ${admins.length} admins. Another admin can also help in Settings, Team, People.` : '', buttons: [...some.map(({ login, name }) => `${name} (${login})`.slice(0, 60)), 'Cancel'], defaultId: some.length, cancelId: some.length })
        if (chosen >= some.length || !host.isOpen()) return
        said = await run([some[chosen]!.login])
      }
      if (said.code !== 0) { await host.say('No sign-in was changed', sentencesOf(said.err) || `The command did not work. Start ${product.title} again, then try once more.`, 'error'); return }
      const once = onceIn(said.out), text = textIn(said.out)
      const sentence = sentencesOf(said.out.split('SalesSuiteTeam')[0] ?? '').split('\n')[0] ?? 'The sign-in is reset.'
      const chosen = await host.ask({
        type: 'info', message: 'The sign-in is reset',
        detail: `${sentence}\n\nIf the admin works at this computer, press "Choose a new password here". If they work at another computer, press "Copy the text", and they choose File, "${NEW_TEXT}" there. The text works once, and for a short time.`,
        buttons: [...(once ? ['Choose a new password here'] : []), ...(text ? ['Copy the text'] : []), 'Close'], defaultId: 0, cancelId: (once ? 1 : 0) + (text ? 1 : 0),
      })
      if (once && chosen === 0) { host.showWindow(); host.showPage(`/invitation#${once}`) }
      else if (text && chosen === (once ? 1 : 0)) await clipboard.writeText(text)
    } catch {
      await host.say('No sign-in was changed', `The command could not be started. Start ${product.title} again, then try once more.`, 'error')
    }
  }

  /** The entries of the menu File that depend on whose data the program shows. */
  const fileItems = (own: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] => joined()
    ? [{ label: NEW_TEXT, click: () => void newText() }, { label: LEAVE, click: () => void leaveTeam() }, { type: 'separator' }]
    : [...own, { label: JOIN, click: () => void joinTeam() }, { type: 'separator' }]
  const helpItems = (): MenuItemConstructorOptions[] => joined() ? [] : [{ label: NO_SIGN_IN, click: () => void adminCantSignIn() }]

  /** The file that gives the page of the main window its one request to the window program. Not for a joined program, whose pages come from another computer. */
  function pagePreferences(): { preload?: string } {
    const preload = path.join(import.meta.dirname, 'preload.cjs')
    return !joined() && existsSync(preload) ? { preload } : {}
  }

  /** Once, when the program is ready: what a page may ask for, and what the computer's power tells. */
  function begin() {
    // Only the page in the main window of a program with its own data may ask, and only while it shows a page of the program itself.
    const fromThePage = (event: Electron.IpcMainInvokeEvent): BrowserWindow | null => {
      const made = host.window()
      const frame = event.senderFrame
      return made && !made.isDestroyed() && event.sender === made.webContents && frame !== null && frame === made.webContents.mainFrame && host.ownAddress(frame.url) && !joined() && event.sender.session === session.defaultSession ? made : null
    }
    // A page asks for a folder, for the backups. The person picks, and only the name goes back.
    ipcMain.handle(PICK_FOLDER, async (event): Promise<string | null> => {
      const made = fromThePage(event)
      if (!made) return null
      const { canceled, filePaths } = await dialog.showOpenDialog(made, { title: product.title, properties: ['openDirectory', 'createDirectory'] })
      return canceled ? null : filePaths[0] ?? null
    })
    // A page offers "Join a team". The page learns only that the question was opened: the text and the answer stay with the window program.
    ipcMain.handle(JOIN_TEAM, (event): boolean => {
      if (!fromThePage(event) || !host.isOpen()) return false
      void joinTeam()
      return true
    })
    powerMonitor.on('on-ac', awakeNow)
    powerMonitor.on('on-battery', awakeNow)
    powerMonitor.on('resume', awakeNow)
  }

  /** At the end of the program. */
  function end() { setAwake(false); removeIcon() }

  return { joined, seen, staysForOthers: () => isMainComputer(last), stayAsIcon, mayQuit, forgetTeam, fileItems, helpItems, pagePreferences, begin, end }
}
