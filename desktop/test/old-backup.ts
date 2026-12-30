import { createWriteStream, existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import yazl from 'yazl'
import { leftOut, OLD_FORMAT, thisSystem } from '../src/backup.js'
import type { DataPlaces } from '../src/places.js'

/**
 * A backup as earlier versions of the window program made it: a plain copy of the database's own files, made while the database was
 * stopped. Such files are on people's drives, so the tests make some and open them.
 */
export async function makeOldBackup({ folder }: Pick<DataPlaces, 'folder'>, file: string, app: string, version: string): Promise<void> {
  const zip = new yazl.ZipFile()
  zip.addBuffer(Buffer.from(JSON.stringify({ app, format: OLD_FORMAT, version, madeAt: new Date().toISOString(), system: thisSystem }, null, 2)), 'backup.json')
  const walk = (name: string) => {
    zip.addEmptyDirectory(name)
    for (const entry of readdirSync(path.join(folder, name), { withFileTypes: true })) {
      const inside = `${name}/${entry.name}`
      if (leftOut(inside)) continue
      if (entry.isDirectory()) walk(inside)
      else if (entry.isFile()) zip.addFile(path.join(folder, inside), inside, { mode: 0o100600 })
    }
  }
  for (const part of ['database', 'data']) if (existsSync(path.join(folder, part))) walk(part)
  zip.addFile(path.join(folder, 'database-password'), 'database-password', { mode: 0o100600 })
  zip.end()
  await pipeline(zip.outputStream, createWriteStream(file))
}
