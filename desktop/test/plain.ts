import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { product } from '../src/product.js'

/**
 * The installed program for the tests of the pages and of the AI connection: started as a person starts it, on a data
 * folder of its own, and ended the way its installer ends it. Nothing here needs Playwright, so tests with a Playwright
 * of their own can use it. Only one copy can be open at a time, because the program keeps to one address.
 */
export interface OpenProgram {
  /** Quits, and comes back when server and database have stopped too. */
  quit(): Promise<void>
}

export const programUrl = `http://127.0.0.1:${product.port}`
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const answers = () => new Promise<boolean>((resolve) => {
  const socket = connect(product.port, '127.0.0.1', () => { socket.destroy(); resolve(true) })
  socket.once('error', () => resolve(false))
})

/** What of a data folder is the program's own. The rest belongs to its window, which makes it anew. */
const OWN = ['database', 'database-password', 'data', 'version.json']

/** A new data folder with a space and an accent in its name: empty, or with the data of a program that is closed. */
export function newData(from?: string): string {
  const folder = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'José Ruiz ')))
  if (from) for (const name of OWN) if (existsSync(path.join(from, name))) cpSync(path.join(from, name), path.join(folder, name), { recursive: true })
  return folder
}
export const removeData = (folder: string) => rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 })

/** The database of an open program. */
export function databaseOf(folder: string): string {
  // The fourth line of this file is the port.
  const port = Number(readFileSync(path.join(folder, 'database', 'postmaster.pid'), 'utf8').split(/\r?\n/)[3])
  return `postgres://suite:${readFileSync(path.join(folder, 'database-password'), 'utf8').trim()}@127.0.0.1:${port}/postgres`
}

/** `given`: the installed .exe, or the .app of a Mac. */
export async function openProgram(given: string, folder: string): Promise<OpenProgram> {
  const file = path.resolve(given.endsWith('.app') ? path.join(given, 'Contents/MacOS', product.title) : given)
  if (!existsSync(file)) throw new Error(`There is no program at ${file}.`)
  // Another copy would answer in the place of this one, and the tests would write into its data.
  if (await answers()) throw new Error(`Something answers at ${programUrl} already. Close it first: the tests use only a program that they opened.`)
  const start = (...more: string[]) => spawn(file, [`--user-data-dir=${folder}`, ...more], { stdio: 'ignore' })
  const child = start()
  let over = false
  const ended = new Promise<void>((resolve) => { child.once('exit', () => { over = true; resolve() }); child.once('error', () => { over = true; resolve() }) })
  const logs = () => ['messages.log', 'server.log', 'database.log'].map((name) => { try { return `${name}:\n${readFileSync(path.join(folder, 'logs', name), 'utf8').slice(-4000)}` } catch { return '' } }).join('\n')
  const quit = async () => {
    if (!over) {
      const asks = start('--quit')
      asks.once('error', () => undefined)
      const late = setTimeout(() => { child.kill(); asks.kill() }, 120_000)
      await ended
      clearTimeout(late)
    }
    for (let i = 0; i < 100 && await answers(); i++) await wait(200)
  }
  for (const until = Date.now() + 240_000; Date.now() < until && !over; await wait(250)) {
    const health = await fetch(`${programUrl}/api/health`).catch(() => null)
    if (health?.ok) return { quit }
  }
  const said = logs()
  await quit()
  throw new Error(`The program did not open its pages:\n${said}`)
}
