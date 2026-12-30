import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import yazl from 'yazl';
import type { Part } from './format.js';

/** Writes one ZIP file piece by piece: nothing in it is held in memory but the names. */
export class ZipWriter {
  readonly #zip = new yazl.ZipFile();
  readonly #stop = new AbortController();
  readonly #done: Promise<void>;
  readonly #at: Date;
  readonly parts: Part[] = [];
  /** So many bytes of the file are written. */
  written = 0;

  /** The file must not be there yet. */
  constructor(file: string, at: Date, cancel?: AbortSignal) {
    this.#at = at;
    const count = new Transform({ transform: (piece: Buffer, _encoding, done) => { this.written += piece.length; done(null, piece); } });
    const signal = cancel ? AbortSignal.any([cancel, this.#stop.signal]) : this.#stop.signal;
    this.#done = pipeline(this.#zip.outputStream as Readable, count, createWriteStream(file, { flags: 'wx', mode: 0o600 }), { signal });
    // A full disk ends the reading of what goes in too. Whoever waits is told by `add` or `end`.
    this.#done.catch((error: unknown) => this.#stop.abort(error));
  }

  /** Adds one file and waits until all of it was read. */
  async add(name: string, from: Readable, level: number): Promise<Part> {
    const hash = createHash('sha256');
    let bytes = 0;
    const through = new Transform({ transform(piece: Buffer, _encoding, done) { hash.update(piece); bytes += piece.length; done(null, piece); } });
    this.#zip.addReadStream(through, name, { mtime: this.#at, mode: 0o100600, compressionLevel: level });
    try {
      await pipeline(from, through, { signal: this.#stop.signal });
    } catch (error) {
      // The first cause: a disk that is full, not the stop that came of it.
      if (this.#stop.signal.aborted) throw this.#stop.signal.reason;
      this.#stop.abort(error);
      throw error;
    }
    const part = { name, bytes, sha256: hash.digest('hex') };
    this.parts.push(part);
    return part;
  }

  /** Writes the last file, given whole, and ends the ZIP. */
  async end(name: string, text: string): Promise<void> {
    this.#zip.addBuffer(Buffer.from(text), name, { mtime: this.#at, mode: 0o100600 });
    this.#zip.end();
    await this.#done;
  }

  /** Gives up. The file on the disk is closed when this returns. */
  async abandon(why: unknown): Promise<void> {
    this.#stop.abort(why);
    await this.#done.catch(() => undefined);
  }
}
