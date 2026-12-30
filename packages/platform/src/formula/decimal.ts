/**
 * Exact decimal numbers. JavaScript's own numbers would give 0.1 + 0.2 <> 0.3 and could not agree with PostgreSQL's
 * `numeric`, which the compiled formulas use.
 */

/** The most decimal places a result keeps, in the evaluator and in SQL. */
export const MAX_SCALE = 39;

const POWER_SCALE = 160n;

const NUMBER = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;

export class Decimal {
  static readonly ZERO = new Decimal(0n, 0);
  static readonly ONE = new Decimal(1n, 0);

  private constructor(readonly units: bigint, readonly scale: number) {}

  /** Null when the text is not a number. */
  static parse(text: string): Decimal | null {
    const match = NUMBER.exec(text.trim());
    if (!match || (!match[2] && !match[3])) return null;
    const fraction = match[3] ?? '';
    const exponent = Number(match[4] ?? 0);
    if (Math.abs(exponent) > 10_000) return null;
    let units = BigInt((match[2] ?? '') + fraction);
    let scale = fraction.length - exponent;
    if (scale < 0) {
      units *= 10n ** BigInt(-scale);
      scale = 0;
    }
    return new Decimal(match[1] === '-' ? -units : units, scale).round(MAX_SCALE);
  }

  static from(value: number | bigint): Decimal {
    if (typeof value === 'bigint') return new Decimal(value, 0);
    if (Number.isSafeInteger(value)) return new Decimal(BigInt(value), 0);
    const parsed = Number.isFinite(value) ? Decimal.parse(String(value)) : null;
    if (!parsed) throw new RangeError(`Not a number: ${value}`);
    return parsed;
  }

  /** The way PostgreSQL turns a double into `numeric`: 15 significant digits. */
  static fromDouble(value: number): Decimal {
    return Decimal.parse(value.toPrecision(15))!;
  }

  get sign(): -1 | 0 | 1 {
    return this.units > 0n ? 1 : this.units < 0n ? -1 : 0;
  }

  negate(): Decimal {
    return new Decimal(-this.units, this.scale);
  }

  abs(): Decimal {
    return this.units < 0n ? this.negate() : this;
  }

  plus(other: Decimal): Decimal {
    const scale = Math.max(this.scale, other.scale);
    return new Decimal(this.at(scale) + other.at(scale), scale);
  }

  minus(other: Decimal): Decimal {
    return this.plus(other.negate());
  }

  times(other: Decimal): Decimal {
    return new Decimal(this.units * other.units, this.scale + other.scale).round(MAX_SCALE);
  }

  dividedBy(other: Decimal): Decimal {
    const numerator = this.units * 10n ** BigInt(MAX_SCALE + other.scale);
    const denominator = other.units * 10n ** BigInt(this.scale);
    return new Decimal(divideHalfUp(numerator, denominator), MAX_SCALE);
  }

  /** The sign follows the dividend, as in SQL. */
  remainder(other: Decimal): Decimal {
    const scale = Math.max(this.scale, other.scale);
    return new Decimal(this.at(scale) % other.at(scale), scale);
  }

  /** A whole power, to 30 decimal places. The caller keeps the size of the result in bounds. */
  power(exponent: number): Decimal {
    const one = 10n ** POWER_SCALE;
    let base = this.at(MAX_SCALE) * 10n ** (POWER_SCALE - BigInt(MAX_SCALE));
    if (exponent < 0) base = divideHalfUp(one * one, base);
    let result = one;
    for (let left = Math.abs(exponent); left > 0; left = Math.floor(left / 2)) {
      if (left % 2 === 1) result = divideHalfUp(result * base, one);
      if (left > 1) base = divideHalfUp(base * base, one);
    }
    return new Decimal(result, Number(POWER_SCALE)).round(30);
  }

  /** Half away from zero; a negative scale rounds to tens, hundreds and so on. */
  round(scale: number): Decimal {
    if (this.scale <= scale) return this;
    const rounded = divideHalfUp(this.units, 10n ** BigInt(this.scale - scale));
    return scale >= 0 ? new Decimal(rounded, scale) : new Decimal(rounded * 10n ** BigInt(-scale), 0);
  }

  /** Cuts digits off, toward zero. */
  truncate(scale = 0): Decimal {
    if (this.scale <= scale) return this;
    const cut = this.units / 10n ** BigInt(this.scale - scale);
    return scale >= 0 ? new Decimal(cut, scale) : new Decimal(cut * 10n ** BigInt(-scale), 0);
  }

  /** The nearest whole number toward minus infinity. */
  floor(): Decimal {
    const cut = this.truncate();
    return this.sign < 0 && cut.compare(this) !== 0 ? cut.minus(Decimal.ONE) : cut;
  }

  ceil(): Decimal {
    return this.negate().floor().negate();
  }

  compare(other: Decimal): number {
    const scale = Math.max(this.scale, other.scale);
    const a = this.at(scale);
    const b = other.at(scale);
    return a < b ? -1 : a > b ? 1 : 0;
  }

  /** Plain digits without trailing zeros, never an exponent. */
  toString(): string {
    const digits = (this.units < 0n ? -this.units : this.units).toString().padStart(this.scale + 1, '0');
    const whole = digits.slice(0, digits.length - this.scale);
    const fraction = digits.slice(digits.length - this.scale).replace(/0+$/, '');
    const text = this.scale > 0 && fraction ? `${whole}.${fraction}` : whole;
    return this.units < 0n ? `-${text}` : text;
  }

  toNumber(): number {
    return Number(this.toString());
  }

  private at(scale: number): bigint {
    return scale === this.scale ? this.units : this.units * 10n ** BigInt(scale - this.scale);
  }
}

function divideHalfUp(numerator: bigint, denominator: bigint): bigint {
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const result = (n * 2n + d) / (d * 2n);
  return negative ? -result : result;
}
