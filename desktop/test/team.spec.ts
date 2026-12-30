import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import { makeCertificate } from '../../apps/sales/src/server/office/certificate.js'
import { OfficeDoor } from '../../apps/sales/src/server/office/door.js'
import { toText } from '../../apps/sales/src/server/office/text.js'
import { product } from '../src/product.js'
import { closeOutside, endAll, menu, messages, newDataFolder, openOutside, outsideInto, pages, processes, quit, removeDataFolder, start } from './program.js'
import { thing } from './thing.js'

// The installed program joins a team and leaves it again, in its real window. The main computer of the team is a door on
// this computer's inner address with made-up pages behind it. Those pages leave behind everything a page can leave: a copy
// in the cache that is good for a year, a cookie, stored values, and a service worker that answers every request itself.
// After leaving, the program must show its own pages again, and nothing of that may be left.

const TEAM = 'installed-team-0123456789', MAIN = 'FRONT-DESK', OWN = 'Halloran Before The Team'
const TEAM_PAGE = 'The page of the team', FROM_WORKER = 'Answered by the worker of the team'
const WORKER = `self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => e.respondWith(new Response('<!doctype html><title>team</title><h1>${FROM_WORKER}</h1>', { headers: { 'content-type': 'text/html' } })));`
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>team</title></head><body><h1>${TEAM_PAGE}</h1>
<script>localStorage.setItem('left-by-the-team', 'yes'); document.cookie = 'left-by-the-team=yes; path=/; max-age=86400'; navigator.serviceWorker.register('/worker.js').then(() => navigator.serviceWorker.ready).then(() => { document.body.dataset.worker = 'ready'; });</script></body></html>`

const folders: string[] = []
const own = (page: Page): boolean => page.url().startsWith(`http://127.0.0.1:${product.port}/`)
/** The headline of the window that is open now. Joining and leaving close the window and open a new one. */
const headline = async (app: ElectronApplication): Promise<string | null> => {
  const page = app.windows().find(own)
  return page ? await page.locator('h1').first().textContent({ timeout: 2000 }).catch(() => null) : null
}
/** What the person copied, without touching the clipboard of this computer: the program reads and empties this one. */
const copied = (app: ElectronApplication, text: string) => app.evaluate(({ clipboard }, held) => {
  const box = { held };
  (globalThis as unknown as { copiedForTheTest: typeof box }).copiedForTheTest = box
  clipboard.readText = (async () => box.held) as typeof clipboard.readText
  clipboard.clear = (() => { box.held = '' }) as typeof clipboard.clear
}, text)
const inClipboard = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as { copiedForTheTest: { held: string } }).copiedForTheTest.held)

test.beforeAll(() => openOutside(thing))
test.afterAll(() => closeOutside(thing))
test.beforeEach(() => { expect(processes(), 'the program must be closed before the tests').toEqual([]) })
test.afterEach(async () => {
  endAll()
  await expect.poll(processes, { timeout: 30_000, message: 'processes of the program still run' }).toEqual([])
  for (const folder of folders.splice(0)) removeDataFolder(folder)
})

test('joins a team from the menu, shows the pages of its main computer, and after leaving shows its own again with nothing of the team left', async () => {
  test.skip(thing.standIn !== null, 'only the real program knows teams')
  const data = newDataFolder()
  folders.push(data)
  const { app } = await start(data, { answer: { 'Join a team': 'Join', [`Join the team on the computer "${MAIN}"?`]: 'Join', 'Leave the team?': 'Leave the team' } })
  await outsideInto(app, path.join(data, 'opened-outside.txt'))
  const version = await app.evaluate(({ app: a }) => a.getVersion())
  const first = await pages(app)
  await thing.save(first, OWN)
  expect(await thing.isThere(first, OWN)).toBe(true)

  // The main computer of the team: its door on this computer's inner address only.
  const { pem, cert } = await makeCertificate()
  const came: string[] = [], asked: string[] = []
  const door: OfficeDoor = new OfficeDoor({
    pem, teamId: TEAM, lets: () => true,
    hello: () => ({ ok: true, app: 'sales-suite', version, name: MAIN, at: ['127.0.0.1'], port: door.port }),
    seen: (_address, computer) => { if (!came.includes(computer)) came.push(computer) },
    handle: (req: IncomingMessage, res: ServerResponse) => {
      asked.push(`${req.method} ${req.url}`)
      req.resume()
      if (req.url === '/worker.js') { res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'public, max-age=31536000, immutable' }); res.end(WORKER); return }
      if (req.url?.startsWith('/api/')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); return }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable' })
      res.end(PAGE)
    },
  })
  const port = await door.open([{ name: 'inner', address: '127.0.0.1', bits: 8 }], 4629)
  expect(port, 'the made-up main computer found no free port').not.toBeNull()
  try {
    const text = toText({ v: 1, id: TEAM, cert, at: ['127.0.0.1'], name: MAIN, port: port!, program: version })
    await copied(app, `Here is the text for joining:\n\n${text}\n`)

    // File, Join a team…: two questions, then the window opens again with the pages of the team.
    await menu(app, 'Join a team')
    await expect.poll(() => headline(app), { timeout: 120_000 }).toBe(TEAM_PAGE)
    expect(messages(data).map((one) => one.message)).toEqual(expect.arrayContaining(['Join a team', `Join the team on the computer "${MAIN}"?`]))
    expect(messages(data).find((one) => one.message.startsWith('Join the team on'))?.detail).toContain('What you typed and did not save yet is lost')
    expect(existsSync(path.join(data, 'joined.json'))).toBe(true)
    expect(readFileSync(path.join(data, 'joined.json'), 'utf8')).toContain(TEAM)
    expect(came).toHaveLength(1)
    expect(await inClipboard(app), 'the text stays in the clipboard').toBe('')
    // Its own data rests: no database runs for it while it shows the team's.
    expect(processes().filter((line) => /postgres/i.test(line))).toEqual([])
    // The worker of the team's page takes over: from now on it answers everything this window asks.
    const joined = app.windows().find(own)!
    await expect(joined.locator('body[data-worker="ready"]')).toHaveCount(1, { timeout: 30_000 })
    await joined.reload()
    await expect(joined.locator('h1')).toHaveText(FROM_WORKER)

    // File, Leave the team…: the program's own pages again, with what was entered before.
    await menu(app, 'Leave the team')
    await expect.poll(() => headline(app), { timeout: 120_000 }).not.toBe(FROM_WORKER)
    const back = await pages(app)
    await expect.poll(() => thing.isThere(back, OWN).catch(() => false), { timeout: 120_000 }).toBe(true)
    expect(existsSync(path.join(data, 'joined.json'))).toBe(false)
    expect(existsSync(path.join(data, 'forget-pages')), 'the note that the pages still have to be forgotten').toBe(false)
    // Nothing of the team's pages is left for the pages of this computer, which have the same address.
    const left = await back.evaluate(async () => ({
      workers: (await navigator.serviceWorker.getRegistrations()).length,
      stored: localStorage.getItem('left-by-the-team'),
      cookie: document.cookie.includes('left-by-the-team'),
      caches: (await caches.keys()).length,
    }))
    expect(left).toEqual({ workers: 0, stored: null, cookie: false, caches: 0 })
    await back.reload()
    await expect(back.locator('h1', { hasText: FROM_WORKER })).toHaveCount(0)
    await expect(back.locator('h1', { hasText: TEAM_PAGE })).toHaveCount(0)
    expect(await thing.isThere(back, OWN)).toBe(true)
    // The main computer is asked nothing more once the program has left.
    const before = asked.length
    await new Promise((done) => setTimeout(done, 6000))
    expect(asked.slice(before)).toEqual([])
    expect(messages(data).map((one) => one.message)).toContain('Leave the team?')
    expect(existsSync(path.join(data, 'opened-outside.txt'))).toBe(false)
  } finally {
    await quit(app).catch(() => undefined)
    await door.close()
  }
})
