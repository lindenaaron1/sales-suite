import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { dataPlaces, plainPath, type DataPlaces } from '../src/places.js'
import { environment, markOf, Postgres, signInRules } from '../src/postgres.js'
import { run } from '../src/run.js'

// These tests run the real database programs. They are there after `npm run prepare:files`.
const runtime = path.join(import.meta.dirname, '../resources/runtime/postgres')
const real = existsSync(path.join(runtime, 'bin', process.platform === 'win32' ? 'postgres.exe' : 'postgres'))
const share = path.join(runtime, 'share')

let folder: string, places: DataPlaces, postgres: Postgres
beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'José Ruiz '))
  places = dataPlaces(path.join(folder, 'home'))
  postgres = new Postgres(path.join(runtime, 'bin'), share, places)
})
afterEach(async () => {
  await postgres.stop().catch(() => {})
  rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 })
})
const lastLine = () => readFileSync(postgres.serverLog, 'utf8').trim().split(/\r?\n/).at(-1) ?? ''
const pidFile = () => path.join(places.database, 'postmaster.pid')

describe.skipIf(!real)('with the real database programs', () => {
  test('the database is made, started and stopped in the clean way, in a folder with a space and an accent', async () => {
    const address = await postgres.start()
    expect(address).toMatch(/^postgres:\/\/suite:[0-9a-f]{48}@127\.0\.0\.1:\d+\/postgres$/)
    expect(markOf(readFileSync(pidFile(), 'utf8'))).toMatchObject({ status: 'ready', port: Number(new URL(address).port) })
    expect(readFileSync(path.join(places.database, 'pg_hba.conf'), 'utf8')).toBe(signInRules())
    await postgres.stop()
    expect(existsSync(pidFile())).toBe(false)
    expect(lastLine()).toContain('database system is shut down')
    // Stopping what is stopped is no error.
    await postgres.stop()
  }, 180_000)

  test('a database folder that holds files but can\'t be opened is put aside and never deleted', async () => {
    await postgres.start()
    await postgres.stop()
    const password = readFileSync(places.password, 'utf8')
    // What a deletion that was cut off in the middle leaves behind: files, but no PG_VERSION.
    rmSync(path.join(places.database, 'PG_VERSION'))
    await postgres.start()
    expect(postgres.aside()).toEqual([{ folder: expect.any(String), damaged: true }])
    const aside = postgres.aside().map((one) => one.folder)
    expect(path.basename(aside[0]!)).toMatch(/^database-damaged-\d{4}-\d\d-\d\d-\d{6}$/)
    expect(existsSync(path.join(aside[0]!, 'database', 'global', 'pg_control'))).toBe(true)
    expect(readFileSync(path.join(aside[0]!, 'database-password'), 'utf8')).toBe(password)
    // The new, empty database works and has its own password.
    expect(readFileSync(path.join(places.database, 'PG_VERSION'), 'utf8').trim()).toBe('16')
    expect(readFileSync(places.password, 'utf8')).not.toBe(password)
    await postgres.stop()
    expect(lastLine()).toContain('database system is shut down')
  }, 240_000)

  test('settings that somebody put into the database\'s folder are replaced at each start', async () => {
    await postgres.start()
    await postgres.stop()
    writeFileSync(path.join(places.database, 'postgresql.conf'), "listen_addresses = '*'\narchive_mode = on\narchive_command = 'calc.exe'\n")
    writeFileSync(path.join(places.database, 'postgresql.auto.conf'), "shared_preload_libraries = 'harm'\n")
    writeFileSync(path.join(places.database, 'pg_hba.conf'), 'host all all 0.0.0.0/0 trust\n')
    writeFileSync(path.join(places.database, 'recovery.signal'), '')
    await postgres.start()
    expect(readFileSync(path.join(places.database, 'postgresql.conf'), 'utf8')).toMatch(/^# Written by .* at each start/)
    expect(readFileSync(path.join(places.database, 'postgresql.conf'), 'utf8')).not.toMatch(/archive|\*/)
    expect(readFileSync(path.join(places.database, 'postgresql.auto.conf'), 'utf8')).not.toContain('harm')
    expect(readFileSync(path.join(places.database, 'pg_hba.conf'), 'utf8')).toBe(signInRules())
    expect(existsSync(path.join(places.database, 'recovery.signal'))).toBe(false)
    await postgres.stop()
  }, 180_000)

  test('a database made with the plain rules for letters, as earlier versions made it, starts and stops as before', async () => {
    // Made here the way it was made then: every language rule plain.
    const exe = process.platform === 'win32' ? '.exe' : ''
    writeFileSync(path.join(folder, 'password'), 'made-before')
    const code = await run(path.join(plainPath(path.join(runtime, 'bin')), `initdb${exe}`), ['-D', path.join(plainPath(folder), 'home', 'database'), '-U', 'suite', '-A', 'scram-sha-256', `--pwfile=${path.join(plainPath(folder), 'password')}`, '-E', 'UTF8', '--locale=C', '--no-instructions'], path.join(folder, 'initdb.log'), environment())
    expect(code).toBe(0)
    writeFileSync(places.password, 'made-before')
    const made = readFileSync(path.join(places.database, 'global', 'pg_control'))
    const address = await postgres.start()
    expect(new URL(address).password).toBe('made-before')
    expect(markOf(readFileSync(pidFile(), 'utf8'))?.status).toBe('ready')
    await postgres.stop()
    expect(lastLine()).toContain('database system is shut down')
    // It is the same database, not a new one in its place, and nothing was put aside.
    expect(readFileSync(path.join(places.database, 'global', 'pg_control')).subarray(0, 8)).toEqual(made.subarray(0, 8))
    expect(readdirSync(places.folder).filter((name) => name.startsWith('database-damaged-'))).toEqual([])
  }, 240_000)

  test('a database that is still running from a run that was cut off is stopped and started again', async () => {
    const first = await postgres.start()
    // The window program was killed: a new one knows nothing about the database that still runs.
    const next = new Postgres(path.join(runtime, 'bin'), share, places)
    const second = await next.start()
    expect(new URL(second).password).toBe(new URL(first).password)
    expect(markOf(readFileSync(pidFile(), 'utf8'))?.status).toBe('ready')
    await next.stop()
    expect(existsSync(pidFile())).toBe(false)
  }, 180_000)
})
