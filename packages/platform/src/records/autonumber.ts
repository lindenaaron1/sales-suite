/** `INV-{YYYY}-{0000}`, 7 and the day `2026-12-31` give `INV-2026-0007`. A longer number is never cut. */
export function formatAutoNumber(format: string, n: number, today: string): string {
  const [year, month, day] = today.split('-') as [string, string, string];
  const dates: Readonly<Record<string, string>> = { YYYY: year, YY: year.slice(2), MM: month, DD: day };
  return format.replace(/\{([^}]*)\}/g, (whole, inside: string) => {
    if (/^0+$/.test(inside)) return String(n).padStart(inside.length, '0');
    return dates[inside.toUpperCase()] ?? whole;
  });
}

/** What is wrong with a display format, or null. */
export function autoNumberProblem(format: string): string | null {
  if (format.length > 30) return 'The display format can have 30 characters at most.';
  const numbers = format.match(/\{0+\}/g) ?? [];
  if (numbers.length !== 1) return 'The display format needs one number place, such as {0000}.';
  const others = (format.match(/\{[^}]*\}/g) ?? []).filter((p) => !/^\{(0+|YYYY|YY|MM|DD)\}$/i.test(p));
  return others.length > 0 ? `The display format can't use ${others[0]}.` : null;
}
