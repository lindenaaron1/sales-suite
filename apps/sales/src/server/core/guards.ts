import { SaveError, type RecordChange, type RunContext, type SaveHook } from '@sales-suite/platform';
import { teamOf } from '../team/state.js';

const fromPerson = (ctx: RunContext): boolean => ctx.source === 'page' || ctx.source === 'import' || ctx.source === 'builder';
const changed = ({ old, record }: RecordChange, field: string): boolean => (old?.values[field] ?? null) !== (record.values[field] ?? null);

type What = 'added' | 'renamed' | 'off' | 'changed';
const ALONE: Readonly<Record<What, string | null>> = { added: 'This program has one person, the owner. No other user can be added.', renamed: 'The user name of the owner stays as it is.', off: 'The owner can\'t be switched off.', changed: null };
const IN_A_TEAM: Readonly<Record<What, string>> = {
  added: 'People are added on the page People in Settings, by an admin.', renamed: 'A sign-in name is changed on the page People in Settings, by an admin.',
  off: 'A person is switched off and on again on the page People in Settings, by an admin.', changed: 'What is known about a person of the team is changed on the page People in Settings, by an admin.',
};

/**
 * Who works with the program is decided in one place only. Without a team there is the owner and nobody else: they change their own name,
 * title, e-mail and phone, and nothing makes a second user, renames the owner or switches them off. In a team an admin adds, changes and
 * switches off people on the team's page, which keeps their sign-in in step, and no page, import or automation changes a User record at all.
 */
export const ownerGuard: SaveHook = {
  name: 'One owner',
  async beforeSaveMany(ctx, changes) {
    const refused = new Map<string, SaveError>();
    if (!fromPerson(ctx) && ctx.source !== 'automation') return refused;
    let words: Readonly<Record<What, string | null>> | null = null;
    for (const change of changes) {
      if (change.object !== 'User') continue;
      const what: What = change.isNew ? 'added' : changed(change, 'Username') ? 'renamed' : changed(change, 'IsActive') ? 'off' : 'changed';
      words ??= (await teamOf(ctx.db)).mode === 'solo' ? ALONE : IN_A_TEAM;
      const message = words[what];
      if (message !== null) refused.set(change.record.id, new SaveError([{ field: null, message, code: 'INSUFFICIENT_ACCESS_OR_READONLY' }]));
    }
    return refused;
  },
};
