import { Unzip, UnzipInflate, type UnzipFile } from 'fflate';
import { DataError } from '../errors.js';

/** A small zip can hold an enormous file. No sheet of a real workbook comes near this. */
const MAX_BYTES = 4 * 1024 ** 3;

export const brokenWorkbook = (): DataError => new DataError('BAD_FILE', 'This Excel file is damaged or not complete. Open it in Excel, save it again as .xlsx and choose it once more.');
export const tooLarge = (): DataError => new DataError('TOO_LARGE', 'This Excel file is too large to read. Save the sheet as a CSV file and choose that.');

/** The bytes of one file in a zip, piece by piece. Yields nothing when the zip has no such file. */
export async function* unzipEntry(zip: AsyncIterable<Uint8Array>, name: string, maxBytes = MAX_BYTES): AsyncGenerator<Uint8Array> {
  let ready: Uint8Array[] = [];
  let failed = false;
  let wanted: UnzipFile | null = null;
  let finished = false;
  let bytes = 0;

  const unzip = new Unzip((file) => {
    if (wanted || file.name !== name) return;
    wanted = file;
    file.ondata = (error, data, final) => {
      if (error) failed = true;
      else if (data.length > 0) ready.push(data);
      if (final) finished = true;
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  const push = (piece: Uint8Array, last: boolean): void => {
    try {
      unzip.push(piece, last);
    } catch {
      failed = true;
    }
    if (failed) throw brokenWorkbook();
  };

  for await (const chunk of zip) {
    for (let at = 0; at < chunk.length; at += 65_536) {
      push(chunk.subarray(at, at + 65_536), false);
      const out = ready;
      ready = [];
      for (const piece of out) {
        bytes += piece.length;
        if (bytes > maxBytes) throw tooLarge();
        yield piece;
      }
      if (finished) return;
    }
  }
  push(new Uint8Array(0), true);
  yield* ready;
  if (wanted && !finished) throw brokenWorkbook();
}

export async function* decodeText(chunks: AsyncIterable<Uint8Array>, encoding = 'utf-8'): AsyncGenerator<string> {
  const decoder = new TextDecoder(encoding);
  for await (const chunk of chunks) yield decoder.decode(chunk, { stream: true });
  const rest = decoder.decode();
  if (rest) yield rest;
}
