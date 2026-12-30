import { useLoad, useCrm } from '../sales/api/context';
import type { Loaded } from '../sales/api/context';
import type { Crm } from '../sales/api/client';
import { createTeamApi, type PersonName } from './api';
import { useTeamMode } from './store';

const FRESH_MS = 60_000;
const asked = new WeakMap<Crm, { readonly at: number; readonly names: Promise<readonly PersonName[]> }>();
/** Many fields of one page ask for the same names, so an answer serves for a minute. */
function namesOf(crm: Crm): Promise<readonly PersonName[]> {
  const known = asked.get(crm);
  if (known && Date.now() - known.at < FRESH_MS) return known.names;
  const names = createTeamApi(crm.send).names();
  asked.set(crm, { at: Date.now(), names });
  names.catch(() => asked.delete(crm));
  return names;
}

/** The people of the team, by name. With one person there are none, and nothing is asked. */
export function useNames(wanted = true): Loaded<readonly PersonName[]> {
  const crm = useCrm();
  const mode = useTeamMode();
  return useLoad(wanted && mode !== 'solo' ? 'team-names' : null, () => namesOf(crm));
}
