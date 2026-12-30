/** One admin, two managers with two reps each, and somebody who has left. A stranger and a person who is only half signed in belong to the tests of the door. */
export const PEOPLE = ['admin', 'ma', 'mb', 'a1', 'a2', 'b1', 'b2', 'off'] as const;
export type Who = (typeof PEOPLE)[number];

export interface Person {
  readonly firstName: string;
  readonly lastName: string;
  readonly role: 'Admin' | 'Manager' | 'Rep';
  readonly manager: Who | null;
}

export const ABOUT: Readonly<Record<Who, Person>> = {
  admin: { firstName: 'Ada', lastName: 'Moor', role: 'Admin', manager: null },
  ma: { firstName: 'Mila', lastName: 'Aster', role: 'Manager', manager: null },
  mb: { firstName: 'Milo', lastName: 'Birch', role: 'Manager', manager: null },
  a1: { firstName: 'Ann', lastName: 'Alder', role: 'Rep', manager: 'ma' },
  a2: { firstName: 'Abe', lastName: 'Acorn', role: 'Rep', manager: 'ma' },
  b1: { firstName: 'Bea', lastName: 'Bramble', role: 'Rep', manager: 'mb' },
  b2: { firstName: 'Bob', lastName: 'Briar', role: 'Rep', manager: 'mb' },
  off: { firstName: 'Olga', lastName: 'Oak', role: 'Rep', manager: 'mb' },
};

/** Those who still work here. */
export const ACTIVE: readonly Who[] = PEOPLE.filter((who) => who !== 'off');
export const REPS: readonly Who[] = ['a1', 'a2', 'b1', 'b2'];

/** The managers of a person, all levels up. */
export function above(who: Who): readonly Who[] {
  const { manager } = ABOUT[who];
  return manager === null ? [] : [manager, ...above(manager)];
}

/** Somebody of the other team: a person sees nothing of theirs. */
export const ACROSS: Readonly<Record<Who, Who>> = { admin: 'b2', ma: 'b1', mb: 'a1', a1: 'b2', a2: 'b1', b1: 'a2', b2: 'a1', off: 'a1' };

/**
 * What a text belongs to. Every text of the test world holds the word of its kind and its person, such as
 * `secret-of-b2`, so one search over an answer finds whatever has leaked into it.
 */
export type Kind =
  /** A record that is private, and all that hangs on it: the owner, the managers above, admins. */
  | 'secret'
  /** On a record that everybody may read. */
  | 'shared'
  /** What a person set up for themselves: settings, favorites, own lists and templates, imports, keys. Nobody's business, not even a manager's. */
  | 'mine'
  /** A record of one person about a private record of another: both sides see it, each with those above them. */
  | 'across'
  /** A file on no record: its maker's alone. */
  | 'loose';

export const KINDS: readonly Kind[] = ['secret', 'shared', 'mine', 'across', 'loose'];

export const wordOf = (kind: Kind, who: Who): string => `${kind}-of-${who}`;

/** Who may read a word. */
export function readersOf(kind: Kind, who: Who): ReadonlySet<Who> {
  switch (kind) {
    case 'shared': return new Set(PEOPLE);
    case 'mine': case 'loose': return new Set<Who>([who, 'admin']);
    case 'secret': return new Set<Who>([who, ...above(who), 'admin']);
    case 'across': return new Set<Who>([who, ...above(who), ACROSS[who], ...above(ACROSS[who]), 'admin']);
  }
}

/** A word that stands beside the secret one, for searching and filtering: a request never holds a secret word itself, so an answer that only repeats what was asked is no leak. */
export const baitOf = (who: Who | 'nobody'): string => `hook-${who}`;
export const mailOf = (who: Who | 'nobody'): string => `${baitOf(who)}@example.com`;
/** An amount that no other record has. */
export const amountOf = (who: Who): number => 73_910_000 + PEOPLE.indexOf(who) * 10_131;
