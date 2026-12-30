// A small stand-in for the part of Electron that the window program uses, so that src/main.ts itself can be tried without a window.
import { EventEmitter } from 'node:events'

export interface Box { message: string; detail: string; buttons: string[]; answer: (button: string) => void }
/**
 * What a test sets and reads of the computer around the program: what is copied, the icons beside the clock, what keeps the computer awake, its power,
 * what pages may ask for, and what was deleted of the things the pages kept (`cleared`, in its order; `clearFails` names the one that does not work).
 */
const around = () => ({ clipboard: '', trays: [] as Tray[], awake: [] as number[], onBattery: false, handlers: new Map<string, (event: unknown, ...more: unknown[]) => unknown>(), picked: null as string | null, menu: null as unknown, cleared: [] as string[], clearFails: null as string | null })
export const seen = { boxes: [] as Box[], windows: [] as BrowserWindow[], notices: [] as string[], exit: null as number | null, version: '1.0.0', data: '', program: '', ...around() }
/** Clears what was seen, and drops the listeners of the program that was started before. */
export function fresh(data: string, program: string) {
  Object.assign(seen, { boxes: [], windows: [], notices: [], exit: null, version: '1.0.0', data, program, ...around() })
  app.removeAllListeners()
  powerMonitor.removeAllListeners()
}

const event = () => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true } })
class App extends EventEmitter {
  commandLine = { getSwitchValue: (name: string) => (name === 'user-data-dir' ? seen.data : '') }
  isPackaged = false
  getPath(name: string) { return name === 'userData' ? seen.data : `${seen.data}-${name}` }
  setPath() {}
  getName() { return 'Stand-in' }
  getVersion() { return seen.version }
  getAppPath() { return seen.program }
  setAppUserModelId() {}
  requestSingleInstanceLock() { return true }
  whenReady() { return Promise.resolve() }
  quit() { this.emit('before-quit', event()) }
  exit(code: number) { seen.exit ??= code }
}
export const app = new App()

const clears = (what: string) => async () => { if (seen.clearFails === what) throw new Error(`${what} did not work.`); seen.cleared.push(what) }
const defaultSession = {
  setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, flushStorageData() {},
  clearCache: clears('cache'), clearCodeCaches: clears('code'), clearStorageData: clears('storage'), clearAuthCache: clears('passwords'),
}
export const session = { defaultSession }
class Contents extends EventEmitter {
  session = defaultSession
  url = ''
  loads = 0
  /** What the window program ran inside the page. */
  scripts: string[] = []
  readonly owner: BrowserWindow
  /** The page itself, as opposed to a frame inside it. */
  readonly mainFrame: { readonly url: string }
  constructor(owner: BrowserWindow) {
    super()
    this.owner = owner
    const page = this
    this.mainFrame = { get url() { return page.url } }
  }
  getURL() { return this.url }
  async executeJavaScript(code: string) { this.scripts.push(code); return true }
  setWindowOpenHandler() {}
  reload() { this.loads += 1 }
}
export class BrowserWindow extends EventEmitter {
  static getAllWindows() { return [...seen.windows] }
  static fromWebContents(contents: Contents) { return contents.owner }
  static getFocusedWindow() { return null }
  webContents = new Contents(this)
  /** What the window was made with. */
  readonly options: { webPreferences?: { preload?: string } }
  #shown = false
  #gone = false
  constructor(options: { webPreferences?: { preload?: string } } = {}) {
    super()
    this.options = options
    seen.windows.push(this)
    app.emit('web-contents-created', {}, this.webContents)
    app.emit('browser-window-created', {}, this)
    setImmediate(() => { if (!this.#gone) this.emit('ready-to-show') })
  }
  isDestroyed() { return this.#gone }
  /** Electron's own words when a window is used after its end. */
  #there() { if (this.#gone) throw new TypeError('Object has been destroyed') }
  isVisible() { this.#there(); return this.#shown }
  show() { this.#there(); const was = this.#shown; this.#shown = true; if (!was) this.emit('show') }
  hide() { this.#there(); this.#shown = false }
  focus() { this.#there() }
  isMinimized() { return false }
  isMaximized() { return false }
  getNormalBounds() { return { x: 0, y: 0, width: 1000, height: 800 } }
  async loadURL(url: string) { this.webContents.url = url; this.webContents.loads += 1 }
  close() { const e = event(); this.emit('close', e); if (!e.defaultPrevented) this.destroy() }
  destroy() { if (this.#gone) return; this.#gone = true; this.#shown = false; seen.windows.splice(seen.windows.indexOf(this), 1); this.emit('closed') }
}

export const dialog = {
  /** Stays open until the test answers it. */
  showMessageBox: (...all: unknown[]) => {
    const { message, detail = '', buttons = [] } = all.at(-1) as { message: string; detail?: string; buttons?: string[] }
    return new Promise<{ response: number }>((resolve) => {
      seen.boxes.push({ message, detail, buttons, answer: (button) => { if (!buttons.includes(button)) throw new Error(`"${message}" offers only: ${buttons.join(', ')}`); resolve({ response: buttons.indexOf(button) }) } })
    })
  },
  showErrorBox: (_title: string, message: string) => { seen.boxes.push({ message, detail: '', buttons: [], answer: () => {} }) },
  /** The person picks the folder a test has named, or closes the box. */
  showOpenDialog: async () => (seen.picked === null ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [seen.picked] }),
}
export const Menu = { buildFromTemplate: (template: unknown) => template, setApplicationMenu(menu: unknown) { seen.menu = menu } }
export const nativeImage = { createFromPath: () => ({ resize: () => ({}) }) }
export class Notification { readonly #body: string; constructor({ body }: { body: string }) { this.#body = body } show() { seen.notices.push(this.#body) } }
/** An icon beside the clock. It is in `seen.trays` until the program takes it away. */
export class Tray extends EventEmitter {
  toolTip = ''
  menu: unknown = null
  constructor() { super(); seen.trays.push(this) }
  setToolTip(text: string) { this.toolTip = text }
  setContextMenu(menu: unknown) { this.menu = menu }
  destroy() { const at = seen.trays.indexOf(this); if (at >= 0) seen.trays.splice(at, 1) }
}
export const powerMonitor = Object.assign(new EventEmitter(), { isOnBatteryPower: () => seen.onBattery })
let blockers = 0
/** `seen.awake` holds what keeps the computer awake right now. */
export const powerSaveBlocker = {
  start: () => { blockers += 1; seen.awake.push(blockers); return blockers },
  stop(id: number) { const at = seen.awake.indexOf(id); if (at >= 0) seen.awake.splice(at, 1) },
}
export const clipboard = { readText: async () => seen.clipboard, writeText: async (text: string) => { seen.clipboard = text }, clear() { seen.clipboard = '' } }
/** What a page may ask the window program for. A test asks through `seen.handlers`. */
export const ipcMain = { handle(channel: string, answer: (event: unknown, ...more: unknown[]) => unknown) { seen.handlers.set(channel, answer) } }
export const screen = { getAllDisplays: () => [] }
export const shell = { openExternal: async () => {}, openPath: async () => '' }
