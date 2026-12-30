import type { FieldDef, FieldValue } from '../../src/contracts.js';

/** Random numbers that are the same at every run. */
export function randomizer(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const TEXTS = [
  '12', '-3.50', '1e3', 'abc', ' 7 ', '.5', 'Ohio', 'ohio', 'Zebra Street', "O'Brien & Sons", '<b>"x"</b>', 'a;b', '%_\\', 'é ü ñ',
  '😀 hello 😀', '2026-02-29', '2024-02-29', '2026-3-5', '2026-03-05 07:08:09', '2026-03-05 25:00:00Z', '13:45:10.250', '99:00:00.000',
  '003xx000004TmiQ', '003xx000004TmiQAAS', 'javascript:alert(1)', 'https://example.com/?a=1&b=2', 'line one\nline two', '  ', 'NY', 'TX',
  '10,000', '$5', '--1', '\x01\x03\x10', '1234567890123456789012345678901234567890.123',
];
const NUMBERS = ['0', '1', '-1', '0.5', '-0.5', '2.5', '-2.5', '7', '12', '100', '-100', '99999.99', '0.005', '-0.004', '1000000000', '15', '3'];
const DAYS = ['2024-02-29', '2025-12-31', '2026-01-31', '2026-12-28', '2027-01-03', '0001-03-01', '9999-10-31', '1970-01-01', '1969-12-31'];

export interface Pools {
  /** Values that the formulas compare with, so that both outcomes come up. */
  readonly texts?: readonly string[];
  readonly now: Date;
}

/** An ordinary, an odd or a blank value for a field. */
export function randomValue(def: Pick<FieldDef, 'type' | 'scale' | 'picklist'>, random: () => number, pools: Pools): FieldValue {
  const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!;
  if (def.type !== 'boolean' && random() < 0.2) return null;
  const near = (): number => pools.now.getTime() + Math.round((random() - 0.5) * 800 * 86_400_000);
  switch (def.type) {
    case 'boolean':
      return random() < 0.5;
    case 'double': case 'currency': case 'percent': case 'int': {
      const scale = def.type === 'int' ? 0 : def.scale ?? 0;
      return Number((random() < 0.5 ? Number(pick(NUMBERS)) : (random() - 0.3) * 1000).toFixed(scale)) || 0;
    }
    case 'date':
      return random() < 0.3 ? pick(DAYS) : random() < 0.2 ? pools.now.toISOString().slice(0, 10) : new Date(near()).toISOString().slice(0, 10);
    case 'datetime':
      return random() < 0.1 ? pools.now.toISOString() : new Date(Math.floor(near() / 1000) * 1000).toISOString();
    case 'time':
      return new Date(Math.floor(random() * 86_400_000)).toISOString().slice(11);
    case 'picklist':
      return random() < 0.95 && def.picklist?.length ? pick(def.picklist).value : pick(TEXTS.slice(3, 9));
    case 'multipicklist':
      return (def.picklist ?? []).filter(() => random() < 0.4).map((v) => v.value).join(';') || null;
    default:
      return pools.texts?.length && random() < 0.7 ? pick(pools.texts) : pick(TEXTS);
  }
}
