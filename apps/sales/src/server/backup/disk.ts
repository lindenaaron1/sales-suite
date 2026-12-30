import { open, rename as renameFile, rm, stat, statfs } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { BackupProblem, bytesInWords } from './format.js';

export const codeOf = (error: unknown): string => String((error as NodeJS.ErrnoException | null)?.code ?? '');

const IN_USE = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);

/** Renames a file or folder, also over a file. A virus scanner or a sync tool can hold it for a moment, so it is tried again for some seconds. */
export async function rename(from: string, to: string, tries = 12): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await renameFile(from, to);
    } catch (error) {
      if (attempt >= tries || !IN_USE.has(codeOf(error))) throw error;
      await new Promise((done) => { setTimeout(done, 200 * attempt); });
    }
  }
}

export const exists = (path: string): Promise<boolean> => stat(path).then(() => true, (error: unknown) => {
  if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR') return false;
  throw error;
});

export const remove = (path: string): Promise<void> => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

/** Makes the disk write what the computer still holds in memory. Some network drives and memory sticks can't be asked for that. */
export async function toDisk(path: string): Promise<void> {
  const file = await open(path, 'r+').catch(() => null);
  try {
    await file?.sync();
  } catch (error) {
    if (['ENOSPC', 'EIO', 'EDQUOT'].includes(codeOf(error))) throw error;
  } finally {
    await file?.close();
  }
}

/** `folder` may still have to be made. */
export async function freeBytes(folder: string): Promise<number> {
  let there = resolve(folder);
  while (!(await exists(there)) && dirname(there) !== there) there = dirname(there);
  const { bavail, bsize } = await statfs(there);
  return Number(bavail) * Number(bsize);
}

/** 4 GB less one byte: the largest file of the way many memory sticks are formatted. */
const FAT_LIMIT = 4_294_967_295;

/** Why a backup could not be written to or read from a place, in words for the person; null when the disk is not to blame. */
export function diskProblem(error: unknown, written = 0): BackupProblem | null {
  if (error instanceof BackupProblem) return error;
  const why = (text: string): BackupProblem => new BackupProblem(text, { cause: error });
  const code = codeOf(error);
  // A stick formatted as FAT32 says "too large" or "full", according to the system.
  if (written > FAT_LIMIT - 1_000_000 && ['EFBIG', 'ENOSPC', 'EINVAL', 'EIO', 'UNKNOWN'].includes(code)) return why('The backup is larger than 4 GB, and this drive can\'t hold a file of that size. Format it as exFAT, or choose another drive.');
  if (code === 'ENOSPC' || code === 'EDQUOT') return why(`The disk is full${written > 0 ? ` after ${bytesInWords(written)}` : ''}. Make room on it, or choose another folder.`);
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return why('This folder can\'t be written to: the program has no right to, or a file in it is in use. Choose another folder, or close what uses it.');
  if (code === 'EBUSY') return why('A file is in use by another program. Try again in a moment.');
  if (['ENODEV', 'ENXIO', 'EIO', 'EHOSTDOWN', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTCONN', 'ETIMEDOUT', 'UNKNOWN', 'EBADF'].includes(code)) return why('The drive or the network folder went away. Connect it again.');
  if (code === 'ENOENT' || code === 'ENOTDIR') return why('The folder or the file is not there. If it is on a drive or in a network, connect it.');
  return null;
}
