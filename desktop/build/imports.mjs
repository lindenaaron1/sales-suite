// Which libraries a program or library file asks for: Windows (PE) and Mac (Mach-O) files, read without any tool of the system.
import { closeSync, openSync, readSync, readFileSync } from 'node:fs'

const text = (bytes, at) => { let end = at; while (end < bytes.length && bytes[end] !== 0) end++; return bytes.toString('latin1', at, end) }

/** 'pe', 'macho', 'fat' (a Mac file for two kinds of processor) or null, from the first bytes. */
export function kindOf(file) {
  const head = Buffer.alloc(4)
  const handle = openSync(file, 'r')
  try { if (readSync(handle, head, 0, 4, 0) < 4) return null } finally { closeSync(handle) }
  if (head[0] === 0x4d && head[1] === 0x5a) return 'pe'
  const magic = head.readUInt32BE(0)
  if (magic === 0xcafebabe || magic === 0xcafebabf) return 'fat'
  if (magic === 0xcffaedfe || magic === 0xfeedfacf) return 'macho'
  return null
}

function peImports(bytes) {
  const pe = bytes.readUInt32LE(0x3c)
  if (bytes.toString('latin1', pe, pe + 4) !== 'PE\0\0') return []
  const sections = bytes.readUInt16LE(pe + 6), optional = pe + 24, plus = bytes.readUInt16LE(optional) === 0x20b
  const table = optional + (plus ? 112 : 96) + bytes.readUInt16LE(pe + 20) - (plus ? 112 : 96)
  const all = []
  for (let i = 0; i < sections; i++) {
    const at = table + i * 40
    all.push({ start: bytes.readUInt32LE(at + 12), size: Math.max(bytes.readUInt32LE(at + 8), bytes.readUInt32LE(at + 16)), file: bytes.readUInt32LE(at + 20) })
  }
  const offset = (address) => { const s = all.find((x) => address >= x.start && address < x.start + x.size); return s ? address - s.start + s.file : -1 }
  const names = []
  const directory = (index, entry, nameAt) => {
    const address = bytes.readUInt32LE(optional + (plus ? 112 : 96) + index * 8)
    if (!address) return
    for (let at = offset(address); at >= 0 && at + entry <= bytes.length; at += entry) {
      const name = bytes.readUInt32LE(at + nameAt)
      if (!name) break
      const where = offset(name)
      if (where < 0) break
      names.push(text(bytes, where))
    }
  }
  directory(1, 20, 12) // the import table
  directory(13, 32, 4) // libraries loaded at the first call
  return names
}

function machoImports(bytes, start = 0) {
  const magic = bytes.readUInt32LE(start)
  if (magic !== 0xfeedfacf) return []
  const count = bytes.readUInt32LE(start + 16)
  const names = []
  let at = start + 32
  for (let i = 0; i < count; i++) {
    const command = bytes.readUInt32LE(at), size = bytes.readUInt32LE(at + 4)
    // LC_LOAD_DYLIB, LC_LOAD_WEAK_DYLIB, LC_REEXPORT_DYLIB
    if (command === 0xc || command === 0x80000018 || command === 0x8000001f) names.push(text(bytes, at + bytes.readUInt32LE(at + 8)))
    at += size
  }
  return names
}

/** The parts of a Mac file for several kinds of processor: `{ cpu, offset, size }`. */
export function slices(bytes) {
  const magic = bytes.readUInt32BE(0)
  if (magic !== 0xcafebabe && magic !== 0xcafebabf) return []
  const wide = magic === 0xcafebabf, found = []
  for (let i = 0, at = 8; i < bytes.readUInt32BE(4); i++, at += wide ? 32 : 20) {
    const cpu = bytes.readUInt32BE(at)
    found.push({ cpu: cpu === 0x0100000c ? 'arm64' : cpu === 0x01000007 ? 'x64' : String(cpu), offset: wide ? Number(bytes.readBigUInt64BE(at + 8)) : bytes.readUInt32BE(at + 8), size: wide ? Number(bytes.readBigUInt64BE(at + 16)) : bytes.readUInt32BE(at + 12) })
  }
  return found
}

/** The names of the libraries a file asks for, as written in the file. */
export function importsOf(file) {
  const kind = kindOf(file)
  if (!kind) return []
  const bytes = readFileSync(file)
  if (kind === 'pe') return peImports(bytes)
  if (kind === 'macho') return machoImports(bytes)
  return [...new Set(slices(bytes).flatMap((slice) => machoImports(bytes, slice.offset)))]
}
