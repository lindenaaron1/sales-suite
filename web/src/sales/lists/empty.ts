import type { ActionView } from '../../../../packages/platform/src/api.js';
import type { ListBody } from './body';

/** What an empty list says, and what to do next. `buttons` are those above the list, with the names they have there; `narrowed`: only the records of some people are shown. */
export function emptyWords(plural: string, body: Pick<ListBody, 'filterScope' | 'filters'> | null, buttons: readonly Pick<ActionView, 'type' | 'target' | 'label'>[], narrowed = false): { readonly title: string; readonly text: string | undefined } {
  const named = (target: string): string | undefined => buttons.find((b) => b.type === 'standard' && b.target === target)?.label;
  const [add, bring] = [named('New'), named('Import')];
  const ways = [add && `${add} to add one`, bring && `${bring} to bring a list from a file`].filter(Boolean).join(', or ');
  if (narrowed) return { title: `No ${plural} here.`, text: `This list shows only the ${plural} of some people. Choose "All I can see" above the list to see more${add ? `, or ${add} to add one` : ''}.` };
  if (body?.filterScope === 'Mine' || (body?.filters?.length ?? 0) > 0) {
    return { title: `No ${plural} in this list.`, text: `This list shows only some ${plural}. Choose another list to see more${add ? `, or ${add} to add one` : ''}.` };
  }
  return { title: `No ${plural} yet.`, text: ways ? `Choose ${ways}.` : undefined };
}
