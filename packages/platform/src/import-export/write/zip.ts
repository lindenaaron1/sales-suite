import { Zip, ZipDeflate } from 'fflate';
import { DataError } from '../errors.js';
import { utf8 } from '../files/streams.js';

export interface ZipEntry {
  readonly name: string;
  readonly texts: AsyncIterable<string>;
}

/** The zip format without its 64-bit extension, which the writer doesn't have, ends at 4 GB. */
const LIMIT = 0xffff_ffff;

/** A zip made while it is read: only the piece being packed is in memory. */
export async function* zipped(entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>): AsyncGenerator<Uint8Array> {
  let ready: Uint8Array[] = [];
  let failure: Error | null = null;
  let total = 0;
  const zip = new Zip((error, piece) => {
    if (error) failure = error;
    else ready.push(piece);
  });
  const take = (): Uint8Array[] => {
    if (failure) throw failure;
    const out = ready;
    ready = [];
    for (const piece of out) total += piece.length;
    if (total > LIMIT) throw new DataError('TOO_LARGE', 'The export is larger than a zip file can be (4 GB).');
    return out;
  };

  for await (const { name, texts } of entries) {
    const file = new ZipDeflate(name, { level: 6 });
    zip.add(file);
    let size = 0;
    for await (const piece of utf8(texts)) {
      size += piece.length;
      if (size > LIMIT) throw new DataError('TOO_LARGE', `${name} is larger than a file in a zip can be (4 GB).`);
      file.push(piece);
      yield* take();
    }
    file.push(new Uint8Array(0), true);
    yield* take();
  }
  zip.end();
  yield* take();
}
