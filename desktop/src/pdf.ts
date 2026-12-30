import { BrowserWindow, session, type PrintToPDFOptions, type Session } from 'electron'
import { timingSafeEqual } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { letThrough, printOptions, withoutScripts, type PageOptions } from './pdf-options.js'

const LIMIT = 80_000_000
/** A page that is not ready after this time is given up, so that the next one gets its turn. */
const TIME = 120_000

/** The session of the hidden print window. It keeps nothing, and the main program takes every way out of it (see `guard`). */
export const PRINT_PARTITION = 'print'
let printSession: Session | null = null
/** Is the page file of this print still to be loaded? Only that one request is let through. */
let pageToLoad = false

function ownSession(): Session {
  if (printSession) return printSession
  printSession = session.fromPartition(PRINT_PARTITION)
  printSession.webRequest.onBeforeRequest((request, answer) => {
    const allowed = letThrough(request, pageToLoad)
    if (allowed && request.resourceType === 'mainFrame') pageToLoad = false
    answer({ cancel: !allowed })
  })
  printSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false))
  return printSession
}

async function print(html: string, options: PageOptions): Promise<Buffer> {
  const folder = mkdtempSync(path.join(tmpdir(), 'print-'))
  const file = path.join(folder, 'page.html')
  const window = new BrowserWindow({ show: false, width: 1100, height: 1400, webPreferences: { session: ownSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false } })
  let timer: NodeJS.Timeout | undefined
  try {
    writeFileSync(file, withoutScripts(html))
    pageToLoad = true
    const made = (async () => {
      await window.loadFile(file)
      await window.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
      return window.webContents.printToPDF(printOptions(options) as PrintToPDFOptions)
    })()
    made.catch(() => {})
    const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('the page was not ready in time')), TIME) })
    return await Promise.race([made, late])
  } finally {
    clearTimeout(timer)
    pageToLoad = false
    if (!window.isDestroyed()) window.destroy()
    // A virus scanner may still look at the page. That must not cost the PDF, which is ready.
    try { rmSync(folder, { recursive: true, force: true, maxRetries: 3 }) } catch { /* only a temporary file */ }
  }
}

/** A printer for the server: it sends a page, and this window program's own Chromium makes the PDF. */
export function startPrinter(token: string): Promise<{ url: string; close: () => void }> {
  const same = (given: string) => { const a = Buffer.from(given), b = Buffer.from(token); return a.length === b.length && timingSafeEqual(a, b) }
  let line: Promise<unknown> = Promise.resolve()
  const server: Server = createServer((request, response) => {
    const refuse = (code: number, text: string) => { response.writeHead(code, { 'content-type': 'text/plain' }).end(text) }
    if (request.method !== 'POST' || !same(String(request.headers['x-desktop-token'] ?? ''))) return refuse(403, 'Not allowed')
    const parts: Buffer[] = []
    let size = 0
    request.on('data', (part: Buffer) => { size += part.length; if (size > LIMIT) { refuse(413, 'The page is too large'); request.destroy() } else parts.push(part) })
    request.on('end', () => {
      // One page after the other: two large reports at once could use up the memory.
      line = line.then(async () => {
        try {
          const { html, options } = JSON.parse(Buffer.concat(parts).toString('utf8')) as { html: string; options?: PageOptions }
          const pdf = await print(html, options ?? {})
          response.writeHead(200, { 'content-type': 'application/pdf', 'content-length': pdf.length }).end(pdf)
        } catch (error) {
          refuse(500, `The PDF could not be made: ${error instanceof Error ? error.message : String(error)}`)
        }
      })
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const at = server.address()
      if (!at || typeof at !== 'object') return reject(new Error('no address'))
      resolve({ url: `http://127.0.0.1:${at.port}/`, close: () => server.close() })
    })
  })
}
