import { existsSync } from 'node:fs'
import path from 'node:path'
import { expect, test, vi } from 'vitest'
import { startPrinter } from '../src/pdf.js'

const stand = vi.hoisted(() => ({ page: '' }))
vi.mock('electron', () => ({
  session: { fromPartition: () => ({ webRequest: { onBeforeRequest() {} }, setPermissionRequestHandler() {} }) },
  BrowserWindow: class { webContents = { executeJavaScript: async () => true, printToPDF: async () => Buffer.from('%PDF-made-up') }; async loadFile(file: string) { stand.page = file } isDestroyed() { return false } destroy() {} },
}))
vi.mock('node:fs', async (real) => {
  const fs = await real<typeof import('node:fs')>()
  return { ...fs, rmSync: (file: string, how?: object) => { if (stand.page && file === path.dirname(stand.page)) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); fs.rmSync(file, how) } }
})

test('a PDF that is ready arrives also when a virus scanner still holds the page it was made from', async () => {
  const printer = await startPrinter('token')
  try {
    const answer = await fetch(printer.url, { method: 'POST', headers: { 'x-desktop-token': 'token' }, body: JSON.stringify({ html: '<p>x</p>' }) })
    expect([answer.status, await answer.text()]).toEqual([200, '%PDF-made-up'])
    expect(existsSync(stand.page)).toBe(true)
  } finally {
    printer.close()
    const page = path.dirname(stand.page)
    stand.page = ''
    ;(await import('node:fs')).rmSync(page, { recursive: true, force: true })
  }
})
