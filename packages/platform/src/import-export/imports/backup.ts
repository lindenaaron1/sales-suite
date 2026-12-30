import { createHash } from 'node:crypto';
import type { RecordValues } from '../../contracts.js';
import { DataError } from '../errors.js';
import { gunzipped, gzipped, textLines, utf8 } from '../files/streams.js';
import type { FileStore } from '../files/store.js';

export interface BackupHeader {
  readonly import: string;
  readonly object: string;
  readonly at: string;
}

export interface BackupResult {
  readonly key: string;
  readonly records: number;
  readonly sha256: string;
  readonly readBackAt: string;
}

export interface BackedUpRecord {
  readonly id: string;
  readonly values: RecordValues;
}

/**
 * Writes the records as they are now, one JSON line each after a line that says what they are, then reads the stored
 * file again and compares it with what was written. The import only starts when both are the same.
 */
export async function writeBackup(files: FileStore, key: string, header: BackupHeader, batches: AsyncIterable<readonly BackedUpRecord[]>, now: () => Date): Promise<BackupResult> {
  const written = createHash('sha256');
  let records = 0;
  async function* lines(): AsyncGenerator<string> {
    const first = `${JSON.stringify(header)}\n`;
    written.update(first);
    yield first;
    for await (const batch of batches) {
      for (const record of batch) {
        const line = `${JSON.stringify(record)}\n`;
        written.update(line);
        records += 1;
        yield line;
      }
    }
  }
  await files.write(key, gzipped(utf8(lines())));

  const sha256 = written.digest('hex');
  const stored = createHash('sha256');
  let found = -1;
  try {
    for await (const line of textLines(gunzipped(files.read(key)))) {
      stored.update(`${line}\n`);
      JSON.parse(line);
      found += 1;
    }
  } catch {
    found = -1;
  }
  if (found !== records || stored.digest('hex') !== sha256) {
    throw new DataError('STORAGE', 'The backup copy could not be read back, so the import did not start and nothing was changed. Try again.');
  }
  return { key, records, sha256, readBackAt: now().toISOString() };
}

/** The records of a backup, for putting values back by hand. */
export async function* readBackup(files: FileStore, key: string): AsyncGenerator<BackedUpRecord> {
  let isHeader = true;
  for await (const line of textLines(gunzipped(files.read(key)))) {
    if (!isHeader) yield JSON.parse(line) as BackedUpRecord;
    isHeader = false;
  }
}
