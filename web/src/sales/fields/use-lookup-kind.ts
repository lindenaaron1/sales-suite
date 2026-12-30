import { useEffect, useState } from 'react';
import type { ObjectDef } from '../../../../packages/platform/src/contracts.js';
import { iconOr, type IconName } from '../../ui';
import { objectNamed, useSession } from '../api/context';
import { keep, kept } from '../ui/kept';
import { objectOfId } from './kinds';

/** What it starts with: contacts under Name, accounts under Related To. */
const FIRST = ['Contact', 'Account'];
/** The kind a lookup starts with: the one this person chose there last, else the usual one. */
export const startKind = (targets: readonly string[], last: string | null): string | null =>
  (last !== null && targets.includes(last) ? last : FIRST.find((name) => targets.includes(name)) ?? targets[0] ?? null);

export interface LookupKind {
  /** The object the box looks in. */
  readonly target: ObjectDef;
  readonly choice: { readonly objects: readonly { readonly id: string; readonly label: string; readonly icon: IconName }[]; readonly object: string; readonly onObjectChange: (id: string) => void };
}
/** The small choice of object in front of a lookup that points at several (Name and Related To of a task). Null when there is nothing to choose. */
export function useLookupKind(wanted: boolean, where: string, referenceTo: readonly string[], value: string | null): LookupKind | null {
  const session = useSession();
  const { user } = session;
  const [picked, setPicked] = useState<string | null>(null);
  const own = value ? objectOfId(session, value) ?? null : null;
  // After the X the box goes on looking for the same kind.
  useEffect(() => { if (own) setPicked(own); }, [own]);
  const targets = wanted ? referenceTo.flatMap((name) => objectNamed(session, name) ?? []) : [];
  const key = `lookup:${where}`;
  const now = startKind(targets.map((t) => t.name), picked ?? kept<string>(user.id, key));
  const target = targets.find((t) => t.name === now);
  if (!target || targets.length < 2) return null;
  return {
    target,
    choice: {
      objects: targets.map((t) => ({ id: t.name, label: t.labelPlural, icon: iconOr(t.icon) })), object: target.name,
      onObjectChange: (id) => { setPicked(id); keep(user.id, key, id); },
    },
  };
}
