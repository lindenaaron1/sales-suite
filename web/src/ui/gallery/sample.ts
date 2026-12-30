// Made-up records for the gallery and its tests.
import type { LookupItem } from '..';

export interface Lead { readonly id: string; readonly name: string; readonly company: string; readonly state: string; readonly phone: string; readonly email: string; readonly status: string; readonly assets: number | null; readonly due: string | null }

const FIRST = ['Avery', 'Blake', 'Casey', 'Devon', 'Emery', 'Finley', 'Harper', 'Jordan', 'Logan', 'Morgan'];
const LAST = ['Example', 'Sample', 'Tester', 'Placeholder', 'Madeup', 'Specimen', 'Mockly'];
const THING = ['Widget', 'Gadget', 'Bracket', 'Lantern', 'Pillow', 'Ladder', 'Kettle', 'Basket'];
const KIND = ['Works', 'Supply Co', 'Holdings', 'Partners', 'Manufacturing of the Whole Region'];
const STATES = ['CA', 'NY', 'TX', 'FL', 'WA'];
export const STATUSES = ['New', 'Working', 'Nurturing', 'Qualified', 'Unqualified'];

export const leads = (count: number): Lead[] => Array.from({ length: count }, (_, i) => {
  const first = FIRST[i % FIRST.length]!;
  const last = LAST[(i * 3) % LAST.length]!;
  return { id: `lead-${i}`, name: `${first} ${last}`, company: `${THING[(i * 5) % THING.length]} ${KIND[(i * 7) % KIND.length]}`, state: STATES[i % STATES.length]!, phone: `(555) 555-01${String(i % 100).padStart(2, '0')}`, email: `${first}.${last}${i}@example.com`.toLowerCase(), status: STATUSES[i % STATUSES.length]!, assets: i % 9 === 4 ? null : ((i * 7919) % 9000) * 1000, due: i % 4 === 0 ? null : `2027-0${(i % 9) + 1}-1${i % 9}` };
});

export const PEOPLE: LookupItem[] = [
  { id: 'c1', label: 'Avery Example', description: 'Widget Works', icon: 'standard:contact' }, { id: 'c2', label: 'Blake Sample', description: 'Gadget Supply Co', icon: 'standard:contact' },
  { id: 'c3', label: 'Casey Tester', description: 'Bracket Holdings', icon: 'standard:contact' }, { id: 'c4', label: 'Cameron Specimen', description: 'Kettle Partners', icon: 'standard:contact' },
];
