import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import yauzl, { type Entry, type ZipFile } from 'yauzl';
import { codeOf, diskProblem } from './disk.js';
import { BackupProblem, CONTENTS, DATA, isPartName, readContents, tablePart, type Contents, type Part } from './format.js';

/** What a list of contents may measure, far more than one with a million files. */
const MOST_CONTENTS = 256 * 1024 * 1024;
const MOST_ENTRIES = 2_000_000;
/** The fixed part of what stands before each file in a ZIP. */
const HEADER = 30;

const damaged = (what: string, cause?: unknown): BackupProblem => new BackupProblem(`This backup is damaged or was changed: ${what}. Use another backup.`, { cause });
const notOurs = (cause?: unknown): BackupProblem => new BackupProblem('This file is not a backup of Sales Suite, or it is not complete.', { cause });

/** Only plain files that nobody encrypted, one of each name, that lie one behind the other: nothing counts twice, which is how a small file unpacks to a huge one. */
function checkEntries(entries: readonly Entry[], size: number): void {
  const names = new Set<string>();
  for (const entry of entries) {
    if (entry.isEncrypted() || (entry.compressionMethod !== 0 && entry.compressionMethod !== 8)) throw damaged('a file in it is packed in a way that no backup is');
    // The upper half holds the kind of file as Unix writes it: a link or a device has another one than a plain file.
    const kind = (entry.externalFileAttributes >>> 16) & 0o170000;
    if (kind !== 0 && kind !== 0o100000) throw damaged('it holds a link or something else that is no plain file');
    const name = entry.fileName.toLowerCase();
    if (names.has(name)) throw damaged('it holds two files of one name');
    names.add(name);
  }
  let end = 0;
  for (const entry of [...entries].sort((a, b) => a.relativeOffsetOfLocalHeader - b.relativeOffsetOfLocalHeader)) {
    if (entry.relativeOffsetOfLocalHeader < end) throw damaged('files in it lie over each other');
    end = entry.relativeOffsetOfLocalHeader + HEADER + entry.fileNameLength + entry.compressedSize;
  }
  if (end > size) throw damaged('it is cut off');
}

/** A backup that is open for reading. What it says about itself is checked when it opens, its files by `check`. */
export class BackupFile {
  private constructor(readonly path: string, readonly size: number, readonly contents: Contents, private readonly zip: ZipFile, private readonly entries: ReadonlyMap<string, Entry>) {}

  static async open(path: string, version: string, known: ReadonlyMap<string, string>): Promise<BackupFile> {
    const info = await stat(path).catch((error: unknown) => { throw diskProblem(error) ?? error; });
    if (!info.isFile()) throw new BackupProblem('This is not a file.');
    const zip = await yauzl.openPromise(path, { autoClose: false, strictFileNames: true }).catch((error: unknown) => { throw diskProblem(error) ?? notOurs(error); });
    zip.on('error', () => undefined);
    try {
      if (zip.entryCount > MOST_ENTRIES) throw notOurs();
      const entries: Entry[] = [];
      try {
        for await (const entry of zip.eachEntry()) entries.push(entry);
      } catch (error) {
        // Such as a name that leads out of the folder, which is refused while the list is read.
        throw diskProblem(error) ?? damaged('its list of files is not right', error);
      }
      const list = entries.find((e) => e.fileName === CONTENTS);
      if (!list) throw notOurs();
      if (list.uncompressedSize > MOST_CONTENTS || list.isEncrypted()) throw damaged('its list of contents is too large');
      const text = await whole(zip, list);
      const contents = readContents(text, version, known);
      checkEntries(entries, info.size);
      const byName = new Map(entries.filter((e) => e !== list).map((e) => [e.fileName, e]));
      if (byName.size !== contents.parts.length || contents.parts.some((p) => byName.get(p.name)?.uncompressedSize !== p.bytes)) throw damaged('its files are not the ones it lists');
      if ([...byName.keys()].some((name) => !isPartName(name))) throw damaged('it holds a file with a name that no backup has');
      return new BackupFile(path, info.size, contents, zip, byName);
    } catch (error) {
      zip.close();
      throw error;
    }
  }

  get dataParts(): readonly Part[] {
    return this.contents.parts.filter((p) => p.name.startsWith(DATA));
  }

  /** What all of it measures when it is unpacked. */
  get unpacked(): number {
    return this.contents.parts.reduce((sum, p) => sum + p.bytes, 0);
  }

  /** Reads one file into `to` and checks it on the way. `look` sees every piece. */
  async read(part: Part, to: NodeJS.WritableStream | null, look: (piece: Buffer) => void = () => undefined, signal?: AbortSignal): Promise<void> {
    const hash = createHash('sha256');
    const check = new Transform({ transform(piece: Buffer, _encoding, done) { hash.update(piece); look(piece); done(null, to ? piece : undefined); } });
    const from = await this.zip.openReadStreamPromise(this.entries.get(part.name)!).catch((error: unknown) => { throw diskProblem(error) ?? damaged(`"${part.name}" can't be read`, error); });
    try {
      await (to ? pipeline(from, check, to, { signal }) : pipeline(from, check, async (rest: AsyncIterable<unknown>) => { for await (const _ of rest); }, { signal }));
    } catch (error) {
      signal?.throwIfAborted();
      // What the file is written to (a disk, the database) names its errors with a code; what reads the ZIP doesn't, and unpacking has codes of its own.
      const code = codeOf(error);
      throw code === '' || code.startsWith('Z_') ? damaged(`"${part.name}" can't be read`, error) : error;
    }
    if (hash.digest('hex') !== part.sha256) throw damaged(`"${part.name}" is not what was written`);
  }

  /** Reads all of it once and compares every file with the list. Nothing is written anywhere. */
  async check(signal?: AbortSignal): Promise<void> {
    const rows = new Map(this.contents.tables.map((t) => [tablePart(t.name), t.rows]));
    for (const part of this.contents.parts) {
      let [lines, hasNull] = [0, false];
      const wanted = rows.get(part.name);
      await this.read(part, null, wanted === undefined ? undefined : (piece) => {
        for (let at = piece.indexOf(10); at >= 0; at = piece.indexOf(10, at + 1)) lines += 1;
        hasNull ||= piece.includes(0);
      }, signal).catch((error: unknown) => { throw diskProblem(error) ?? error; });
      // One row is one line: a line break inside a text is written as `\n`.
      if (wanted !== undefined && (lines !== wanted || hasNull)) throw damaged(`"${part.name}" doesn't hold the rows it should`);
    }
  }

  close(): void {
    this.zip.close();
  }
}

async function whole(zip: ZipFile, entry: Entry): Promise<string> {
  const pieces: Buffer[] = [];
  let sum = 0;
  try {
    for await (const piece of await zip.openReadStreamPromise(entry) as Readable) {
      sum = crc32(piece as Buffer, sum);
      pieces.push(piece as Buffer);
    }
  } catch (error) {
    throw diskProblem(error) ?? damaged('its list of contents can\'t be read', error);
  }
  if (sum !== entry.crc32) throw damaged('its list of contents is not what was written');
  return Buffer.concat(pieces).toString('utf8');
}
