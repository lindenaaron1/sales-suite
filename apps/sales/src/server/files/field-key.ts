import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const NAME = 'field-key';
const BYTES = 32;

/**
 * The key of the encrypted fields: made at the first start and kept in the data folder. Without it their values can't be
 * read any more, so it is never written anew when the file is there but damaged.
 */
export async function fieldKey(dataFolder: string): Promise<Buffer> {
  const path = join(dataFolder, NAME);
  await mkdir(dataFolder, { recursive: true });
  const made = randomBytes(BYTES);
  // `wx`: of two servers that start together only one makes the file, and both read it.
  await writeFile(path, made.toString('base64'), { flag: 'wx', mode: 0o600 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error;
  });
  const key = Buffer.from((await readFile(path, 'utf8')).trim(), 'base64');
  if (key.length !== BYTES) throw new Error('The file "field-key" in the data folder is damaged. Put it back from a copy of the folder.');
  return key;
}
