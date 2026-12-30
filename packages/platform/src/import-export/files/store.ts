import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DataError } from '../errors.js';

export type Content = Uint8Array | AsyncIterable<Uint8Array>;

export interface StoredFile {
  readonly bytes: number;
  /** Of the content, in hex. */
  readonly sha256: string;
}

/** Where uploads, backups and exports are kept. Keys look like `imports/<id>/upload`. */
export interface FileStore {
  /** Nobody sees the file before all of it is there. */
  write(key: string, content: Content): Promise<StoredFile>;
  /** Throws a `DataError` with code `STORAGE` when there is no such file. */
  read(key: string): AsyncIterable<Uint8Array>;
  /** No error when the file is already gone. */
  remove(key: string): Promise<void>;
}

export function checkKey(key: string): string {
  if (!/^[\w.-]+(\/[\w.-]+)*$/.test(key) || key.split('/').some((part) => /^\.+$/.test(part))) throw new DataError('STORAGE', 'That is not a valid file key.');
  return key;
}

export const missingFile = (): DataError => new DataError('STORAGE', 'The file is no longer kept.');

export async function* pieces(content: Content): AsyncGenerator<Uint8Array> {
  if (content instanceof Uint8Array) yield content;
  else yield* content;
}

/** For development and tests: files in a folder. */
export function localFileStore(folder: string): FileStore {
  const pathOf = (key: string): string => join(folder, ...checkKey(key).split('/'));
  return {
    async write(key, content) {
      const path = pathOf(key);
      const part = `${path}.${randomBytes(6).toString('hex')}.part`;
      await mkdir(dirname(path), { recursive: true });
      const hash = createHash('sha256');
      let bytes = 0;
      const file = await open(part, 'w');
      try {
        for await (const piece of pieces(content)) {
          hash.update(piece);
          bytes += piece.length;
          await file.writeFile(piece);
        }
      } catch (error) {
        await file.close();
        await rm(part, { force: true });
        throw error;
      }
      await file.close();
      await rename(part, path);
      return { bytes, sha256: hash.digest('hex') };
    },
    async *read(key) {
      const path = pathOf(key);
      if (!(await stat(path).catch(() => null))) throw missingFile();
      yield* createReadStream(path) as AsyncIterable<Uint8Array>;
    },
    async remove(key) {
      await rm(pathOf(key), { force: true });
    },
  };
}
