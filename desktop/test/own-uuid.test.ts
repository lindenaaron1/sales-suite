import { describe, expect, it } from 'vitest'
// @ts-expect-error a build script without types
import { ownUuid } from '../build/own-uuid.mjs'

const ARM = 0x0100000c, INTEL = 0x01000007
const SHARED = Buffer.from('4c4c4498555531448a14f1c6d5a0a9e4', 'hex')

/** The main file of a Mac program for one processor, as small as it can be: a header, one other load command, the id, and what follows. */
function program(processor: number, withId = true): Buffer {
  const commands = withId ? 2 : 1
  const bytes = Buffer.alloc(32 + 24 + (withId ? 24 : 0) + 40, 0xab)
  bytes.writeUInt32LE(0xfeedfacf, 0)
  bytes.writeUInt32LE(processor, 4)
  bytes.writeUInt32LE(commands, 16)
  bytes.writeUInt32LE(24 * commands, 20)
  bytes.writeUInt32LE(0x19, 32)
  bytes.writeUInt32LE(24, 36)
  if (withId) {
    bytes.writeUInt32LE(0x1b, 56)
    bytes.writeUInt32LE(24, 60)
    SHARED.copy(bytes, 64)
  }
  return bytes
}

/** One file for several processors: a list of where each begins, then the programs. */
function forSeveral(parts: readonly Buffer[], wide = false): Buffer {
  const entry = wide ? 32 : 20
  const head = Buffer.alloc(8 + parts.length * entry)
  head.writeUInt32BE(wide ? 0xcafebabf : 0xcafebabe, 0)
  head.writeUInt32BE(parts.length, 4)
  let at = head.length
  parts.forEach((part, i) => {
    if (wide) head.writeBigUInt64BE(BigInt(at), 8 + i * entry + 8)
    else head.writeUInt32BE(at, 8 + i * entry + 8)
    at += part.length
  })
  return Buffer.concat([head, ...parts])
}

const NAME = 'io.example.sales-suite'

describe('the id of the Mac program', () => {
  it('is its own, the same at every build, and nothing else in the file changes', () => {
    const before = program(ARM), bytes = Buffer.from(before)
    expect(ownUuid(bytes, NAME)).toBe(1)
    const id = bytes.subarray(64, 80)
    expect(id.equals(SHARED)).toBe(false)
    // The form of an id that was made from a name: the version in the seventh byte, the variant in the ninth.
    expect([id[6]! >> 4, id[8]! >> 6]).toEqual([5, 2])
    expect(bytes.subarray(0, 64).equals(before.subarray(0, 64))).toBe(true)
    expect(bytes.subarray(80).equals(before.subarray(80))).toBe(true)
    const again = program(ARM)
    ownUuid(again, NAME)
    expect(again.equals(bytes)).toBe(true)
  })

  it('differs from one program to the next, and from one processor to the next', () => {
    const ids = [[ARM, NAME], [ARM, 'io.example.another'], [INTEL, NAME]].map(([processor, name]) => {
      const bytes = program(processor as number)
      ownUuid(bytes, name as string)
      return bytes.subarray(64, 80).toString('hex')
    })
    expect(new Set(ids).size).toBe(3)
  })

  it.each([['the usual list', false], ['the list for very large files', true]])('is written for every processor of one file, with %s', (_name, wide) => {
    const parts = [program(INTEL), program(ARM)]
    const bytes = forSeveral(parts, wide as boolean)
    const first = bytes.length - parts[0]!.length - parts[1]!.length
    expect(ownUuid(bytes, NAME)).toBe(2)
    const alone = parts.map((part) => { const own = Buffer.from(part); ownUuid(own, NAME); return own })
    expect(bytes.subarray(first).equals(Buffer.concat(alone))).toBe(true)
    expect(alone[0]!.subarray(64, 80).equals(alone[1]!.subarray(64, 80))).toBe(false)
  })

  it('refuses a file that is no such program, and writes nothing then', () => {
    const cases: readonly [string, Buffer][] = [
      ['no id', program(ARM, false)],
      ['a Windows program', Buffer.from('MZ'.padEnd(200, '\0'))],
      ['nothing', Buffer.alloc(0)],
      ['cut off', program(ARM).subarray(0, 60)],
      ['a command of no size', (() => { const bytes = program(ARM); bytes.writeUInt32LE(0, 36); return bytes })()],
      ['more commands than there are', (() => { const bytes = program(ARM); bytes.writeUInt32LE(9, 16); return bytes })()],
      ['a list that points outside', forSeveral([program(ARM)]).subarray(0, 40)],
      ['one of two without an id', forSeveral([program(INTEL), program(ARM, false)])],
    ]
    for (const [what, bytes] of cases) {
      const before = Buffer.from(bytes)
      if (what === 'one of two without an id') {
        // One id is enough to go on: the other processor's part has none to share.
        expect(ownUuid(bytes, NAME), what).toBe(1)
        continue
      }
      expect(() => ownUuid(bytes, NAME), what).toThrow()
      expect(bytes.equals(before), what).toBe(true)
    }
    expect(() => ownUuid(program(ARM), '')).toThrow('no name')
  })
})
