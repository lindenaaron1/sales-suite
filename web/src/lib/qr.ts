// Draws a text as a QR code, by ISO/IEC 18004: bytes only, error correction M, sizes 1 to 20. That holds more than 600
// letters; the address for an authenticator app has fewer than 200. Nothing leaves the page: the text is a secret.

/** By size, 1 first: how many correction bytes each block has, and how many blocks there are (level M). */
const CORRECTION = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26];
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16];
export const LARGEST = CORRECTION.length;

/** The places a square of data can take: all but the patterns every code has. */
function roomOf(size: number): number {
  let bits = (16 * size + 128) * size + 64;
  if (size >= 2) {
    const align = Math.floor(size / 7) + 2;
    bits -= (25 * align - 10) * align - 55;
    if (size >= 7) bits -= 36;
  }
  return Math.floor(bits / 8);
}
const dataBytes = (size: number): number => roomOf(size) - CORRECTION[size - 1]! * BLOCKS[size - 1]!;
/** Bits for the number of bytes. */
const countBits = (size: number): number => (size < 10 ? 8 : 16);

// ---------------------------------------------------------------- error correction

/** Multiplies in the field of 256 numbers that QR codes use. */
function times(a: number, b: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i -= 1) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((b >>> i) & 1) * a;
  }
  return z;
}
function divisor(degree: number): number[] {
  const result: number[] = [...Array<number>(degree - 1).fill(0), 1];
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < degree; j += 1) {
      result[j] = times(result[j]!, root);
      if (j + 1 < degree) result[j]! ^= result[j + 1]!;
    }
    root = times(root, 2);
  }
  return result;
}
export function correctionOf(data: readonly number[], degree: number): number[] {
  const by = divisor(degree);
  const rest = Array<number>(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ rest.shift()!;
    rest.push(0);
    by.forEach((d, i) => { rest[i]! ^= times(d, factor); });
  }
  return rest;
}

// ---------------------------------------------------------------- the bytes

function bytesOf(text: Uint8Array, size: number): number[] {
  const bits: number[] = [];
  const put = (value: number, length: number): void => { for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1); };
  const room = dataBytes(size);
  put(4, 4);
  put(text.length, countBits(size));
  for (const byte of text) put(byte, 8);
  put(0, Math.min(4, room * 8 - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((sum, bit) => sum * 2 + bit, 0));
  for (let fill = 0xec; data.length < room; fill ^= 0xec ^ 0x11) data.push(fill);

  // The data is cut into blocks of nearly the same length; the longer ones come last. Then they are woven together.
  const blocks = BLOCKS[size - 1]!;
  const correction = CORRECTION[size - 1]!;
  const short = Math.floor(roomOf(size) / blocks) - correction;
  const shortBlocks = blocks - (roomOf(size) % blocks);
  const parts = Array.from({ length: blocks }, (_, i) => {
    const from = i * short + Math.max(0, i - shortBlocks);
    const part = data.slice(from, from + short + (i < shortBlocks ? 0 : 1));
    return { part, extra: correctionOf(part, correction) };
  });
  const woven: number[] = [];
  for (let i = 0; i <= short; i += 1) for (const { part } of parts) if (i < part.length) woven.push(part[i]!);
  for (let i = 0; i < correction; i += 1) for (const { extra } of parts) woven.push(extra[i]!);
  return woven;
}

// ---------------------------------------------------------------- the picture

const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Where the middles of the small squares stand, across and down. */
export function alignmentOf(size: number): number[] {
  if (size === 1) return [];
  const count = Math.floor(size / 7) + 2;
  const step = Math.floor((size * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const last = size * 4 + 10;
  return [6, ...Array.from({ length: count - 1 }, (_, i) => last - (count - 2 - i) * step)];
}

class Picture {
  readonly width: number;
  readonly dark: boolean[][];
  /** Squares that belong to a pattern, and so hold no data. */
  readonly #fixed: boolean[][];

  constructor(readonly size: number) {
    this.width = size * 4 + 17;
    this.dark = Array.from({ length: this.width }, () => Array<boolean>(this.width).fill(false));
    this.#fixed = this.dark.map((row) => [...row]);
    this.#patterns();
  }

  #set(x: number, y: number, dark: boolean): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.width) return;
    this.dark[y]![x] = dark;
    this.#fixed[y]![x] = true;
  }

  #patterns(): void {
    const { width, size } = this;
    for (let i = 0; i < width; i += 1) {
      this.#set(6, i, i % 2 === 0);
      this.#set(i, 6, i % 2 === 0);
    }
    for (const [x, y] of [[3, 3], [width - 4, 3], [3, width - 4]] as const) {
      for (let dy = -4; dy <= 4; dy += 1) for (let dx = -4; dx <= 4; dx += 1) { const far = Math.max(Math.abs(dx), Math.abs(dy)); this.#set(x + dx, y + dy, far !== 2 && far !== 4); }
    }
    const middles = alignmentOf(size);
    const last = middles.length - 1;
    middles.forEach((x, i) => middles.forEach((y, j) => {
      // Three corners have a large square already.
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) this.#set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
    this.mark(0);
    if (size < 7) return;
    let rest = size;
    for (let i = 0; i < 12; i += 1) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
    const bits = (size << 12) | rest;
    for (let i = 0; i < 18; i += 1) {
      const a = width - 11 + (i % 3);
      const b = Math.floor(i / 3);
      this.#set(a, b, ((bits >>> i) & 1) === 1);
      this.#set(b, a, ((bits >>> i) & 1) === 1);
    }
  }

  /** Writes which mask is used, twice. Level M is 0. */
  mark(mask: number): void {
    let rest = mask;
    for (let i = 0; i < 10; i += 1) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const bits = ((mask << 10) | rest) ^ 0x5412;
    const bit = (i: number): boolean => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i += 1) this.#set(8, i, bit(i));
    this.#set(8, 7, bit(6));
    this.#set(8, 8, bit(7));
    this.#set(7, 8, bit(8));
    for (let i = 9; i < 15; i += 1) this.#set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i += 1) this.#set(this.width - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i += 1) this.#set(8, this.width - 15 + i, bit(i));
    this.#set(8, this.width - 8, true);
  }

  /** In columns of two, from the right, up and down in turn. */
  fill(bytes: readonly number[]): void {
    let i = 0;
    for (let right = this.width - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let step = 0; step < this.width; step += 1) {
        for (const x of [right, right - 1]) {
          const y = ((right + 1) & 2) === 0 ? this.width - 1 - step : step;
          if (this.#fixed[y]![x] || i >= bytes.length * 8) continue;
          this.dark[y]![x] = ((bytes[i >>> 3]! >>> (7 - (i & 7))) & 1) === 1;
          i += 1;
        }
      }
    }
  }

  mask(mask: number): void {
    const turn = MASKS[mask]!;
    this.dark.forEach((row, y) => row.forEach((dark, x) => { if (!this.#fixed[y]![x] && turn(x, y)) row[x] = !dark; }));
  }

  /** How hard it is to read: long runs, squares of one colour, what looks like a corner, too dark or too light. */
  penalty(): number {
    const { dark, width } = this;
    let sum = 0;
    const lines = [...dark, ...dark.map((_, x) => dark.map((row) => row[x]!))];
    for (const line of lines) {
      let run = 1;
      for (let i = 1; i <= width; i += 1) {
        if (i < width && line[i] === line[i - 1]) { run += 1; continue; }
        if (run >= 5) sum += run - 2;
        run = 1;
      }
      const text = line.map((d) => (d ? '1' : '0')).join('');
      for (const corner of ['10111010000', '00001011101']) for (let at = text.indexOf(corner); at >= 0; at = text.indexOf(corner, at + 1)) sum += 40;
    }
    let count = 0;
    dark.forEach((row, y) => row.forEach((d, x) => {
      if (d) count += 1;
      if (x > 0 && y > 0 && d === row[x - 1] && d === dark[y - 1]![x] && d === dark[y - 1]![x - 1]) sum += 3;
    }));
    return sum + Math.floor(Math.abs(count * 20 - width * width * 10) / (width * width)) * 10;
  }
}

/** The squares of the code, row by row; true is dark. */
export function qrOf(text: string): readonly (readonly boolean[])[] {
  const bytes = new TextEncoder().encode(text);
  let size = 1;
  while (size <= LARGEST && 4 + countBits(size) + bytes.length * 8 > dataBytes(size) * 8) size += 1;
  if (size > LARGEST) throw new Error('The text is too long for a picture.');
  const picture = new Picture(size);
  picture.fill(bytesOf(bytes, size));
  let best = 0;
  let least = Infinity;
  for (let mask = 0; mask < MASKS.length; mask += 1) {
    picture.mask(mask);
    picture.mark(mask);
    const penalty = picture.penalty();
    if (penalty < least) { least = penalty; best = mask; }
    // The same mask again takes it away.
    picture.mask(mask);
  }
  picture.mask(best);
  picture.mark(best);
  return picture.dark;
}

/** One path for all dark squares, in a box as wide as the code. */
export const pathOf = (squares: readonly (readonly boolean[])[]): string =>
  squares.flatMap((row, y) => {
    const parts: string[] = [];
    for (let x = 0; x < row.length; x += 1) {
      if (!row[x]) continue;
      const from = x;
      while (row[x + 1]) x += 1;
      parts.push(`M${from} ${y}h${x - from + 1}v1H${from}z`);
    }
    return parts;
  }).join('');
