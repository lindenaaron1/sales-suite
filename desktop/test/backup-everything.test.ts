import { createWriteStream, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { afterEach, beforeEach, expect, test } from 'vitest'
import yazl from 'yazl'
import { unpack } from '../src/backup.js'

let folder: string
beforeEach(() => { folder = mkdtempSync(path.join(tmpdir(), 'backup test ')) })
afterEach(() => { rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })

// The file is packed here by hand: `makeOldBackup` leaves out what the program leaves out, so it would not notice when that is too much.
test('a backup of an earlier version gives back the files that a person added and the key of the encrypted fields', async () => {
  const added = { 'data/field-key': 'a made-up key', 'data/files/0b8e0c3e-7a55-4f0e-9a51-6f1f2f0f7a10': 'a contract', 'data/files/exports/leads.csv': 'Name' }
  const zip = new yazl.ZipFile(), file = path.join(folder, 'b.zip'), out = path.join(folder, 'out')
  for (const [name, text] of Object.entries({ 'backup.json': '{}', 'database/PG_VERSION': '18', 'database-password': 'made-up', ...added })) zip.addBuffer(Buffer.from(text), name)
  zip.end()
  await pipeline(zip.outputStream, createWriteStream(file))
  await unpack(file, out)
  for (const [name, text] of Object.entries(added)) expect(readFileSync(path.join(out, name), 'utf8'), name).toBe(text)
}, 60_000)
