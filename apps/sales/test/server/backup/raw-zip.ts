import { createHash } from 'node:crypto';
import { crc32, deflateRawSync } from 'node:zlib';
import { APP, FORMAT, type Contents } from '../../../src/server/backup/format.js';
import { knownMigrations } from '../../../src/server/backup/known.js';
import { VERSION } from '../../../src/server/version.js';

/** One file of a ZIP, with everything in its headers that somebody could write there. */
export interface RawFile {
  readonly name: string;
  readonly bytes: Buffer;
  readonly packed?: Buffer;
  readonly method?: number;
  readonly flags?: number;
  /** As Unix writes the kind of a file and its rights. */
  readonly mode?: number;
  /** What the list at the end says about its size. */
  readonly says?: number;
  readonly crc?: number;
  /** Uses the content of an earlier file. */
  readonly sameAs?: number;
}

/** Writes any ZIP, also one that no program would write. */
export function rawZip(files: readonly RawFile[]): Buffer {
  const pieces: Buffer[] = [];
  const list: Buffer[] = [];
  const offsets: number[] = [];
  let at = 0;
  for (const file of files) {
    const name = Buffer.from(file.name);
    const method = file.method ?? 8;
    const packed = file.packed ?? (method === 0 ? file.bytes : deflateRawSync(file.bytes));
    const [crc, size, flags] = [file.crc ?? crc32(file.bytes), file.says ?? file.bytes.length, (file.flags ?? 0) | 0x800];
    let offset = at;
    if (file.sameAs === undefined) {
      const head = Buffer.alloc(30);
      head.writeUInt32LE(0x04034b50, 0);
      head.writeUInt16LE(20, 4);
      head.writeUInt16LE(flags, 6);
      head.writeUInt16LE(method, 8);
      head.writeUInt32LE(crc, 14);
      head.writeUInt32LE(packed.length, 18);
      head.writeUInt32LE(size, 22);
      head.writeUInt16LE(name.length, 26);
      pieces.push(head, name, packed);
      at += 30 + name.length + packed.length;
    } else {
      offset = offsets[file.sameAs]!;
    }
    offsets.push(offset);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE((3 << 8) | 20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(flags, 8);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(size, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(((file.mode ?? 0o100600) << 16) >>> 0, 38);
    entry.writeUInt32LE(offset, 42);
    list.push(entry, name);
  }
  const directory = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...pieces, directory, end]);
}

export const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
export const partOf = ({ name, bytes, says }: RawFile): { readonly name: string; readonly bytes: number; readonly sha256: string } => ({ name, bytes: says ?? bytes.length, sha256: sha256(bytes) });

export const KEY: RawFile = { name: 'data/field-key', bytes: Buffer.from(Buffer.alloc(32, 5).toString('base64')) };

/** A list of contents that is right for these files, with what a test wants to be different. */
export async function contentsFor(files: readonly RawFile[], change: Partial<Record<keyof Contents, unknown>> = {}): Promise<RawFile> {
  const contents = {
    app: APP, format: FORMAT, version: VERSION, madeAt: '2026-12-21T18:00:00.000Z', team: null, migrations: [...await knownMigrations()].map(([name, checksum]) => ({ name, checksum })), tables: [], sequences: [],
    parts: files.map(partOf), missing: [], leftOut: [], ...change,
  };
  return { name: 'backup.json', bytes: Buffer.from(JSON.stringify(contents)) };
}
