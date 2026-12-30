import { createHash } from 'node:crypto';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { localFileStore, type FileStore } from '../../src/import-export/index.js';
import { bytesOf } from './support.js';

const content = Buffer.from('0123456789'.repeat(3));
async function* inPieces(size: number): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < content.length; at += size) yield content.subarray(at, at + size);
}
async function* breaking(): AsyncGenerator<Uint8Array> {
  yield content;
  throw new Error('no more');
}

async function check(store: FileStore): Promise<void> {
  const sha256 = createHash('sha256').update(content).digest('hex');
  expect(await store.write('imports/a1/upload', inPieces(7))).toEqual({ bytes: 30, sha256 });
  expect(await bytesOf(store.read('imports/a1/upload'))).toEqual(content);
  await store.remove('imports/a1/upload');
  await store.remove('imports/a1/upload');
  await expect(bytesOf(store.read('imports/a1/upload'))).rejects.toThrow('no longer kept');
  await expect(store.write('../outside', content)).rejects.toThrow('valid file key');
  await expect(store.write('exports/b', breaking())).rejects.toThrow('no more');
  await expect(bytesOf(store.read('exports/b'))).rejects.toThrow('no longer kept');
}

describe('file stores', () => {
  it('keeps files in a folder', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'files-'));
    await check(localFileStore(folder));
    expect(await readdir(join(folder, 'exports'))).toEqual([]);
  });
});
