import { useMemo } from 'react';
import type { FilterItem } from '../../../../packages/platform/src/contracts.js';
import type { PersonName } from '../../team/api';
import { useNames } from '../../team/names';
import { MenuButton } from '../../ui';
import { useAllowed, useSession } from '../api/context';
import { kept } from '../ui/kept';

/** Whose records a list shows: one's own, those of the people below one too, or all that one may see. */
export type Whose = 'mine' | 'team' | 'all';
export const whoseKey = (object: string): string => `list-whose:${object}`;

const WORDS: Readonly<Record<Whose, { readonly label: string; readonly description: string }>> = {
  mine: { label: 'Mine', description: 'Only records you own.' },
  team: { label: 'My team', description: 'Yours, and those of everybody below you.' },
  all: { label: 'All I can see', description: 'Also those that others share with you.' },
};

const NONE: readonly FilterItem[] = [];
export function whoseFilters(whose: Whose, me: string, below: readonly string[]): readonly FilterItem[] {
  if (whose === 'mine') return [{ field: 'OwnerId', operator: 'equals', value: me }];
  return whose === 'team' ? [{ field: 'OwnerId', operator: 'in', value: [me, ...below] }] : NONE;
}

/** The choices of this person: none in a program for one, nor for somebody who has nobody below them. */
export function whoseChoices(names: readonly Pick<PersonName, 'id' | 'inTeam'>[], me: string, leads: boolean): readonly Whose[] {
  const below = names.some((n) => n.inTeam && n.id !== me);
  return below ? ['mine', 'team', 'all'] : leads ? ['mine', 'all'] : [];
}

export interface WhoseChoice {
  /** The names are still on their way, and the kept choice needs them. */
  readonly waits: boolean;
  readonly choices: readonly Whose[];
  readonly below: readonly string[];
}
export function useWhose(object: string): WhoseChoice {
  const { user } = useSession();
  const { team, admin, program } = useAllowed();
  const names = useNames(team);
  const known = names.data;
  return useMemo(() => ({
    waits: team && !known && !names.error && kept(user.id, whoseKey(object)) !== null,
    choices: team && known ? whoseChoices(known, user.id, admin || program.transfer) : [],
    below: (known ?? []).filter((n) => n.inTeam && n.id !== user.id).map((n) => n.id),
  }), [team, known, names.error, user.id, object, admin, program.transfer]);
}

export function WhoseMenu({ value, choices, onChange }: { readonly value: Whose; readonly choices: readonly Whose[]; readonly onChange: (whose: Whose) => void }) {
  return (
    <MenuButton className="dl-whose" label={`Show: ${WORDS[value].label}`} width="medium"
      items={choices.map((c) => ({ id: c, ...WORDS[c], checked: c === value, onSelect: () => onChange(c) }))} />
  );
}

/** "My leads", "My team's leads": what a list is narrowed to, in its status line. */
export const whoseWords = (whose: Whose, plural: string): string | null => (whose === 'mine' ? `My ${plural}` : whose === 'team' ? `My team's ${plural}` : null);
