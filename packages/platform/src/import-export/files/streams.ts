import { Readable, pipeline } from 'node:stream';
import { createGunzip, createGzip } from 'node:zlib';

/** Texts as UTF-8 in pieces of a useful size: a write per row would be slow. */
export async function* utf8(texts: AsyncIterable<string>, size = 65_536): AsyncGenerator<Uint8Array> {
  let waiting = '';
  for await (const text of texts) {
    waiting += text;
    if (waiting.length < size) continue;
    yield Buffer.from(waiting);
    waiting = '';
  }
  if (waiting !== '') yield Buffer.from(waiting);
}

/** An error on either side reaches whoever reads the result, so the pipeline's own report is not needed. */
export function gzipped(content: AsyncIterable<Uint8Array>): AsyncIterable<Uint8Array> {
  return pipeline(Readable.from(content), createGzip(), () => undefined);
}

export function gunzipped(content: AsyncIterable<Uint8Array>): AsyncIterable<Uint8Array> {
  return pipeline(Readable.from(content), createGunzip(), () => undefined);
}

export async function* textLines(content: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const piece of content) {
    const lines = (rest + decoder.decode(piece, { stream: true })).split('\n');
    rest = lines.pop()!;
    yield* lines;
  }
  rest += decoder.decode();
  if (rest !== '') yield rest;
}
