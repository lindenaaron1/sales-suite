import { SAID } from '@sales-suite/platform/api';
import { z } from 'zod';
import { forThePerson, NOT_KEPT } from '../for-the-person.js';
import { KINDS, type Kind } from '../formats/index.js';
import { designPath, getDesign, linkOf, listDesigns } from '../links.js';
import { designOrNull } from '../names.js';
import { PlainError, seg, type Program } from '../program.js';
import { LOOKS, MAKES, REMOVES, tool, type Tool } from '../tool.js';
import { stateOf, useLine, type UseView } from './look.js';

interface Version { readonly version: number; readonly label: string; readonly savedAt: string; readonly summary: string }
interface HistoryEntry {
  readonly at: string; readonly by: string; readonly ref: { readonly kind: Kind; readonly name: string }; readonly label: string; readonly summary: string; readonly wasDeleted: boolean; readonly throughAi?: boolean;
  readonly changes: readonly { readonly what: string; readonly before: string | null; readonly after: string | null }[];
}
interface Binned { readonly id: string; readonly kind: Kind; readonly name: string; readonly label: string; readonly deletedAt: string }

/** With a deleted object or app everything that was made only for it goes too, so the first of them says how to get it back. */
async function fromBin(program: Program, kind: Kind, name: string): Promise<Binned> {
  const bin = await program.call<readonly Binned[]>('GET', `/builder/bin?kind=${kind}`);
  const [found] = bin.filter((b) => b.name === name).sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  if (!found) throw new PlainError(`There is no ${kind} "${name}", and none in the recycle bin. If it went together with an object or an app, bring that back.`);
  return found;
}

export const UNDO: readonly Tool[] = [
  tool({
    name: 'list_history', title: 'See what changed', marks: LOOKS, builds: true,
    description: 'Lists the last changes, newest first: what, when, and whether they were made through an AI. With kind and name it also lists the versions of that design, for restore_version.',
    input: {
      kind: z.enum(KINDS).optional(), name: z.string().optional().describe('The API name, together with kind.'), object: z.string().optional().describe('Only changes that have to do with this object.'),
      limit: z.int().min(1).max(50).default(15),
    },
    run: async ({ kind, name, object, limit }, { program }) => {
      if (name && !kind) throw new PlainError('"kind" is missing: a name needs the kind it belongs to.');
      const query = [kind && `kind=${kind}`, name && `name=${seg(name)}`, object && `object=${seg(object)}`].filter(Boolean).join('&');
      const [{ entries }, versions] = await Promise.all([
        program.call<{ readonly entries: readonly HistoryEntry[] }>('GET', `/builder/history${query && `?${query}`}`),
        kind && name && await designOrNull(program, kind, name) ? program.call<readonly Version[]>('GET', designPath(kind, name, '/versions')) : null,
      ]);
      return {
        data: {
          changes: entries.slice(0, limit).map((e) => ({ at: e.at, by: e.throughAi ? `${e.by}, through AI` : e.by, kind: e.ref.kind, name: e.ref.name, label: e.label, what: e.summary, ...(e.wasDeleted && { in_the_recycle_bin: true }) })),
          ...(versions && { versions: versions.map((v) => ({ version: v.version, label: v.label, at: v.savedAt, what: v.summary })) }),
        },
      };
    },
  }),
  tool({
    name: 'restore_version', title: 'Undo', marks: MAKES, builds: true,
    description: 'Undoes a change: brings back an earlier version of a design, or a design that lies in the recycle bin. Without a version it undoes the last change. Nothing is lost by it: the version before the undo stays in the history too.',
    input: { kind: z.enum(KINDS), name: z.string().min(1).describe('The API name.'), version: z.int().min(1).optional().describe('From list_history. Left out: the one before the newest.') },
    run: async ({ kind, name, version }, { program }) => {
      const now = await designOrNull(program, kind, name);
      if (!now) {
        const { id } = await fromBin(program, kind, name);
        await program.call('POST', `/builder/bin/${seg(id)}/restore`, {}).catch(async (error: unknown) => { throw await forThePerson(program, null, error, 'It is still in the recycle bin. Tell the person in plain words what you wanted to bring back'); });
        const back = await getDesign(program, kind, name);
        return { say: `"${back.label}" is back from the recycle bin.`, data: { kind, name, version: back.version, state: stateOf(back), link: await linkOf(program, back) } };
      }
      const versions = (await program.call<readonly Version[]>('GET', designPath(kind, name, '/versions'))).map((v) => v.version).sort((a, b) => b - a);
      const wanted = version ?? versions[1];
      if (wanted === undefined) throw new PlainError(`"${now.label}" has one version only, so there is nothing to go back to. To take it away, use move_to_recycle_bin.`);
      if (!versions.includes(wanted)) throw new PlainError(`"${now.label}" has no version ${wanted}. It has: ${versions.join(', ')}.`);
      if (wanted === now.version) throw new PlainError(`Version ${wanted} of "${now.label}" is the newest already.`);
      await program.call('POST', designPath(kind, name, '/restore'), { version: wanted }).catch(async (error: unknown) => { throw await forThePerson(program, now, error, NOT_KEPT); });
      let design = await getDesign(program, kind, name);
      // An automation that was running goes on in the version that came back.
      if (now.activeVersion === now.version && design.activeVersion !== design.version) {
        const refused = await program.call('POST', designPath(kind, name, '/activate'), { version: design.version }).then(() => null, (e: unknown) => { if (e instanceof PlainError && e.status === 403) return e.message; throw e; });
        design = await getDesign(program, kind, name);
        if (refused !== null) throw new PlainError(`"${design.label}" is again as it was in version ${wanted}, as version ${design.version}, but it is not switched on: version ${design.activeVersion ?? 'none'} still runs. ${refused} Give them this link: ${await linkOf(program, design)}`, 403);
      }
      return { say: `"${design.label}" is again as it was in version ${wanted}. This is version ${design.version}, ${stateOf(design)}.`, data: { kind, name, version: design.version, state: stateOf(design), link: await linkOf(program, design) } };
    },
  }),
  tool({
    name: 'move_to_recycle_bin', title: 'Move to the recycle bin', marks: REMOVES, builds: true,
    description: 'Takes a design away. It lies in the recycle bin until the person erases it there, and comes back with restore_version; nothing is erased by this tool or by itself. An object takes its records along, and a field its values: then the first call only tells how many, and you ask the person before you call again with person_agreed. For both, Sales Suite then asks the person itself, at the bell. An automation has to be switched off first.',
    input: {
      kind: z.enum(KINDS), name: z.string().min(1).describe('The API name.'),
      person_agreed: z.boolean().default(false).describe('True only after the first call told how many records or values go along, and the person said yes to that.'),
      take_out_first: z.boolean().default(false).describe('Takes it out of the layouts, lists and other places that use it, where that is possible.'),
      with_what_only_it_uses: z.boolean().default(false).describe('For an app: also what was made only for it, such as its objects and reports.'),
    },
    run: async ({ kind, name, person_agreed, take_out_first, with_what_only_it_uses }, { program, told }) => {
      const design = await getDesign(program, kind, name);
      if (kind === 'flow' && design.activeVersion !== null) throw new PlainError(`"${design.label}" is switched on. Switch it off with activate_design and on: false, then call again.`);
      const askFirst = (count: number, what: string): void => {
        // The person can only have agreed to a number that was said.
        const key = `${kind} ${name} ${with_what_only_it_uses} ${count}`;
        if (count === 0 || (person_agreed && told.has(key))) return;
        told.add(key);
        throw new PlainError(`Nothing was moved yet. ${what} Tell the person, and call again with person_agreed when they say yes.`);
      };
      if (kind === 'app') {
        const check = await program.call<AppCheck>('POST', `/builder/apps/${seg(name)}/delete-check`, {});
        if (check.refused) throw new PlainError(check.refused);
        const parts = with_what_only_it_uses ? check.parts : [];
        const records = parts.reduce((sum, p) => sum + (check.records[p.id] ?? 0), 0);
        askFirst(records, `With it go ${records === 1 ? 'one record' : `${records} records`}.`);
        await program.call('POST', `/builder/apps/${seg(name)}/delete`, { parts: parts.map((p) => p.id), switchOff: true });
        return gone(program, kind, name, design.label, parts.map((p) => `${p.kind} "${p.label}"`));
      }
      let uses: readonly UseView[] = [];
      if (kind === 'object') {
        const check = await program.call<ObjectCheck>('POST', `/builder/objects/${seg(name)}/delete-check`, {});
        if (check.refused) throw new PlainError(check.refused);
        askFirst(check.records, `"${design.label}" has ${check.records === 1 ? 'one record, which goes' : `${check.records} records, which go`} with it.`);
        uses = check.uses;
      } else if (kind === 'field') {
        const [object = '', field = ''] = name.split('.');
        const check = await program.call<FieldCheck>('POST', `/builder/fields/${seg(object)}/${seg(field)}/delete-check`, {});
        if (check.locked) throw new PlainError(`"${design.label}" belongs to the program and can't go. Take it off the page instead: change the layout.`);
        askFirst(check.recordsWithValue ?? 1, check.recordsWithValue === null ? `"${design.label}" may hold values, which go with it.` : `${check.recordsWithValue === 1 ? 'One record has' : `${check.recordsWithValue} records have`} a value in "${design.label}", which goes with it.`);
        uses = check.uses.filter((u) => !u.letsGo);
      } else uses = (await program.call<readonly UseView[]>('GET', `/builder/uses?kind=${kind}&name=${seg(name)}`)).filter((u) => !u.letsGo);
      // Nothing is taken out before it is sure that the design can go: half a change would be worse than none.
      const lines = (of: readonly UseView[]): readonly string[] => of.map((u) => JSON.stringify(useLine(u)));
      const stuck = uses.filter((u) => !u.takeOut?.length);
      if (stuck.length > 0) throw new PlainError(`Nothing was changed. "${design.label}" is still used in ${stuck.length === 1 ? 'a place that has' : `${stuck.length} places that have`} to be changed by hand first: save each of them without it, then call again.`, 409, lines(stuck));
      if (uses.length > 0 && !take_out_first) throw new PlainError(`Nothing was changed. "${design.label}" is still used. Call again with take_out_first to take it out of these places, or change them yourself first.`, 409, lines(uses));
      const from = uses.flatMap((u) => u.takeOut ?? []);
      if (from.length > 0) await program.call('POST', '/builder/uses/take-out', { target: { kind, name }, from: from.map((f) => ({ kind: f.kind, name: f.name })) }).catch(async (error: unknown) => { throw await forThePerson(program, design, error, NOT_DELETED); });
      try {
        await program.call('DELETE', designPath(kind, name));
      } catch (error) {
        if (!(error instanceof PlainError) || from.length === 0) throw await forThePerson(program, design, error, NOT_DELETED);
        const out = `"${design.label}" was taken out of ${from.map((f) => `the ${f.kind} ${f.name}`).join(', ')}`;
        if (error.message.includes(SAID.aiWaits)) throw new PlainError(`${out}. ${error.message.replace(SAID.aiWaits, SAID.aiWaits.replace('Nothing was changed yet: y', 'It is not deleted yet: y'))}`, error.status);
        throw new PlainError(`${out}, but it could not go: ${error.message} restore_version on each of them puts it back there.`, error.status);
      }
      return gone(program, kind, name, design.label, []);
    },
  }),
];

const NOT_DELETED = 'Nothing was deleted. Tell the person in plain words what you wanted to delete';

interface AppCheck { readonly refused: string | null; readonly parts: readonly { readonly id: string; readonly kind: string; readonly label: string }[]; readonly records: Readonly<Record<string, number>> }
interface ObjectCheck { readonly refused: string | null; readonly uses: readonly UseView[]; readonly records: number }
interface FieldCheck { readonly locked: boolean; readonly uses: readonly UseView[]; readonly recordsWithValue: number | null }

async function gone(program: Program, kind: Kind, name: string, label: string, along: readonly string[]) {
  if ((await listDesigns(program, kind)).some((d) => d.name === name)) throw new PlainError(`"${label}" is still there. Look where it is used with where_used.`);
  return { say: `"${label}" is in the recycle bin${along.length ? `, with ${along.join(', ')}` : ''}. restore_version with the kind ${kind} and the name ${name} brings it back.` };
}
