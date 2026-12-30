import { createHash } from 'node:crypto'

// macOS knows a program by the id in its main file (the load command LC_UUID), and every program made with the same
// version of Electron carries the same one. The Mac then mixes up their permission for the local network: when one of them
// was refused, the others get no question and reach no computer of the office. So the main file gets an id of its own.

const THIN = 0xfeedfacf, FAT = 0xcafebabe, FAT_64 = 0xcafebabf, LC_UUID = 0x1b
const HEADER = 32, COMMAND = 8, UUID = 16

/** An id that only depends on the name of the program and the kind of processor, so every build of it has the same. */
function idFor(name, processor) {
  const id = createHash('sha256').update(`${name}:${processor}`).digest().subarray(0, UUID)
  id[6] = (id[6] & 0x0f) | 0x50
  id[8] = (id[8] & 0x3f) | 0x80
  return id
}

/**
 * Writes the program's own id into `bytes`, the main file of a Mac program for one processor or for several, and returns
 * how many it wrote. Nothing else in the file changes. A file that is not such a program, or has no id, is an error, and
 * then nothing was written.
 */
export function ownUuid(bytes, name) {
  if (!name) throw new Error('The program has no name to make an id from.')
  const places = []
  const one = (start) => {
    if (start + HEADER > bytes.length || bytes.readUInt32LE(start) !== THIN) throw new Error('This is not a program for a Mac with a 64-bit processor.')
    const processor = bytes.readUInt32LE(start + 4)
    let at = start + HEADER
    for (let left = bytes.readUInt32LE(start + 16); left > 0; left -= 1) {
      if (at + COMMAND > bytes.length) throw new Error('The list of load commands ends before the file says.')
      const size = bytes.readUInt32LE(at + 4)
      if (size < COMMAND || at + size > bytes.length) throw new Error('A load command has a size that cannot be right.')
      if (bytes.readUInt32LE(at) === LC_UUID) {
        if (size < COMMAND + UUID) throw new Error('The id of the program is too short.')
        places.push({ at: at + COMMAND, id: idFor(name, processor) })
      }
      at += size
    }
  }
  const magic = bytes.length >= 8 ? bytes.readUInt32BE(0) : 0
  if (magic === FAT || magic === FAT_64) {
    const entry = magic === FAT ? 20 : 32
    const count = bytes.readUInt32BE(4)
    if (count === 0 || 8 + count * entry > bytes.length) throw new Error('The list of processors cannot be right.')
    for (let i = 0; i < count; i += 1) one(magic === FAT ? bytes.readUInt32BE(8 + i * entry + 8) : Number(bytes.readBigUInt64BE(8 + i * entry + 8)))
  } else one(0)
  if (places.length === 0) throw new Error('The program has no id (LC_UUID).')
  for (const { at, id } of places) id.copy(bytes, at)
  return places.length
}
