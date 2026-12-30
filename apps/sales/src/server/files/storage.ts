import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Where the bytes of files are. Keys are made by the server (`files/<uuid>`), never taken from a request. */
export interface Storage {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  remove(key: string): Promise<void>;
  /** The keys of what was put here before a time. */
  olderThan(time: Date): Promise<readonly string[]>;
}

const KEY = /^files\/[0-9a-f-]{36}$/;

function checked(key: string): string {
  if (!KEY.test(key)) throw new Error('This is not a storage key.');
  return key;
}

/** Each file by its own name (`<uuid>`) in the folder. */
export function folderStorage(folder: string): Storage {
  const path = (key: string): string => join(folder, checked(key).slice('files/'.length));
  const ifThere = <T>(nothing: T) => (error: NodeJS.ErrnoException): T => {
    if (error.code === 'ENOENT') return nothing;
    throw error;
  };
  return {
    async put(key, bytes) {
      await mkdir(folder, { recursive: true });
      // On the disk before its record is: after a power cut a record must not lead to an empty file.
      await writeFile(path(key), bytes, { flush: true });
    },
    get: (key) => readFile(path(key)).catch(ifThere(null)),
    remove: (key) => rm(path(key), { force: true }),
    async olderThan(time) {
      const keys = (await readdir(folder).catch(ifThere([]))).map((name) => `files/${name}`).filter((key) => KEY.test(key));
      const ages = await Promise.all(keys.map((key) => stat(path(key)).then((s) => s.mtimeMs, ifThere(Infinity))));
      return keys.filter((_, i) => ages[i]! < time.getTime());
    },
  };
}

export function memoryStorage(now: () => number = Date.now): Storage {
  const kept = new Map<string, { readonly bytes: Uint8Array; readonly at: number }>();
  return {
    put: async (key, bytes) => { kept.set(checked(key), { bytes, at: now() }); },
    get: async (key) => kept.get(key)?.bytes ?? null,
    remove: async (key) => { kept.delete(key); },
    olderThan: async (time) => [...kept].filter(([, { at }]) => at < time.getTime()).map(([key]) => key),
  };
}
