import { unzipSync } from 'fflate';
import { amountOf, KINDS, PEOPLE, readersOf, wordOf, type Who } from './people.js';

/** Whoever asks: a person, or somebody who is not signed in and may read nothing at all. */
export type Asker = Who | 'stranger';

const plain = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '');

const WORDS = PEOPLE.flatMap((who) => KINDS.map((kind) => ({ word: wordOf(kind, who), plain: plain(wordOf(kind, who)), readers: readersOf(kind, who) })));
const AMOUNTS = PEOPLE.map((who) => ({ amount: amountOf(who), readers: readersOf('secret', who) }));
const mayRead = (readers: ReadonlySet<Who>, asker: Asker): boolean => asker !== 'stranger' && readers.has(asker);

/** A row of the program that the test world made, by its id. */
export interface Known {
  /** Such as `lead of b2`. */
  readonly what: string;
  readonly readers: ReadonlySet<Who>;
  readonly editors: ReadonlySet<Who>;
  /** Those with a record of their own whose lookup points at it: they have its id, and nothing else of it. */
  readonly mayHaveId: ReadonlySet<Who>;
}

/** Everything that can be read in an answer: also what is packed in a zip or an Excel file, and what stands in a header. */
export function textsIn(bytes: Uint8Array, headers: Readonly<Record<string, unknown>> = {}): string {
  const said = Object.entries(headers).map(([name, value]) => `${name}: ${String(value)}`).join('\n');
  let decoded = said;
  try {
    decoded = decodeURIComponent(said);
  } catch { /* a percent sign that is none */ }
  const whole = Buffer.from(bytes);
  const packed = whole.subarray(0, 4).toString('latin1') === 'PK\x03\x04' ? Object.entries(unzipSync(whole)).map(([name, content]) => `${name}\n${textsIn(content)}`) : [];
  return [said, decoded, whole.toString('utf8'), ...packed].join('\n');
}

/** The secrets of others that stand in a text. A word is found however it is written: `Secret_of_B2`, `secret of b2`. */
export function wordsIn(text: string, asker: Asker): readonly string[] {
  const bare = plain(text);
  const words = WORDS.filter(({ plain: word, readers }) => !mayRead(readers, asker) && bare.includes(word)).map(({ word }) => word);
  const numbers = text.replace(/(\d)[,  ](?=\d{3}(?!\d))/g, '$1');
  const amounts = AMOUNTS.filter(({ amount, readers }) => !mayRead(readers, asker) && new RegExp(`(?<!\\d)${amount}(?!\\d)`).test(numbers)).map(({ amount }) => `the amount ${amount}`);
  return [...words, ...amounts];
}

const ID = /(?<![A-Za-z0-9])(?:[A-Za-z0-9]{18}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?![A-Za-z0-9])/g;

/** The ids of others' records in a text, but for those that the asker sent or has in a lookup of a record of their own. */
export function idsIn(text: string, asker: Asker, known: ReadonlyMap<string, Known>, sent: ReadonlySet<string>): readonly string[] {
  const found = new Set(text.match(ID) ?? []);
  return [...found].flatMap((id) => {
    const about = known.get(id);
    return about && !mayRead(about.readers, asker) && !mayRead(about.mayHaveId, asker) && !sent.has(id) ? [`the id of the ${about.what}`] : [];
  });
}

/** Fails with what was found, one of each kind: the same fault with another person's record says nothing new. */
export function noFaults(faults: readonly string[]): void {
  const kinds = new Map<string, string>();
  for (const fault of faults) {
    const kind = fault.replace(/^\w+: /, '').replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|\b(?=[A-Za-z]*\d)[A-Za-z0-9]{15,24}\b/g, '*').replace(/(hook|secret-of|shared-of|mine-of|across-of|loose-of)-\w+/g, '$1').slice(0, 240);
    if (!kinds.has(kind)) kinds.set(kind, fault);
  }
  const shown = [...kinds.values()].slice(0, 25);
  if (faults.length > 0) throw new Error(`${faults.length} faults, ${kinds.size} different ones:\n${shown.map((fault) => `- ${fault}`).join('\n')}${kinds.size > shown.length ? '\n- ...' : ''}`);
}
