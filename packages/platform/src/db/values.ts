/**
 * How PostgreSQL's values reach the engines: numbers as numbers (doubles), dates as `YYYY-MM-DD`,
 * date/times as ISO text in UTC. Without this `pg` gives text for numbers and a local-time Date for dates.
 */
export const VALUE_PARSERS: Readonly<Record<number, (text: string) => unknown>> = {
  20: Number,
  700: Number,
  701: Number,
  1700: Number,
  1082: (text) => text,
  1083: (text) => (text.includes('.') ? text.slice(0, 12).padEnd(12, '0') : `${text}.000`),
  1114: (text) => new Date(`${text.replace(' ', 'T')}Z`).toISOString(),
  1184: isoFromTimestamptz,
};

function isoFromTimestamptz(text: string): string {
  // '2026-12-21 05:00:00.123456+00' or '+05:30': PostgreSQL writes the offset without minutes when they are zero.
  const iso = text.replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1').replace(/([+-]\d\d)$/, '$1:00');
  return new Date(iso).toISOString();
}
