import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AiKeyRow } from '@sales-suite/platform/team-api';
import { connect } from '../../../mcp/src/program.js';
import { wordsOf, wordsOfError } from '../../../mcp/src/server.js';
import { TOOLS } from '../../../mcp/src/tools/index.js';
import { refusalForAi } from '../../src/server/http/ai-routes.js';
import { everything, methodOf, patternOf, send, trespasses, walk } from './ask.js';
import { proofOf, type Visitor } from './door.js';
import { noFaults, wordsIn } from './hunt.js';
import { JOINED, WAITS } from './parts.js';
import { ACTIVE, PEOPLE, readersOf, wordOf } from './people.js';
import { ROUTES } from './routes.js';
import { teamWorld, type Target, type TeamWorld } from './world.js';

const URL = 'http://127.0.0.1:4620';

/**
 * Every tool of the AI connection, with what it is asked about a person's things. `finds`: the answer about one's own has
 * their word in it. The test fails for a tool that is not here.
 */
interface ToolRow {
  readonly about?: (target: Target) => readonly object[];
  readonly plain?: readonly object[];
  readonly finds?: true;
  /** For people who may build only; for all others the tool says so and does nothing. */
  readonly builds?: true;
}
const LEAD = 'Lead';
const TOOL_ROWS: Readonly<Record<string, ToolRow>> = {
  get_started: { plain: [{}] },
  read_plan: { plain: [{}] },
  save_plan: { plain: [{ plan: 'Another plan' }] },
  open_link: { plain: [{ to: 'list', object: LEAD }], about: ({ ids }) => [{ to: 'record', object: LEAD, record_id: ids.lead }] },
  list_apps: { plain: [{}] },
  list_designs: { builds: true, plain: [{ kind: 'listView', object: LEAD }, { kind: 'emailTemplate' }, { kind: 'flow' }] },
  get_design: { builds: true, about: ({ view, template }) => [{ kind: 'listView', name: `Lead.${view}` }, { kind: 'emailTemplate', name: template }] },
  where_used: { builds: true, plain: [{ kind: 'report', name: 'Every_Lead' }] },
  describe_object: { plain: [{}, { object: LEAD }] },
  get_examples: { builds: true, plain: [{ kind: 'report' }, { kind: 'listView' }] },
  create_app: { builds: true, plain: [{ label: '', icon: 'home', color: 'x', tabs: [] }] },
  create_object: { builds: true, plain: [{ label: '', plural_label: '', icon: 'star' }] },
  create_field: { builds: true, plain: [{ object: LEAD, label: 'Badge', name: 'Badge__c', type: 'Text' }] },
  check_design: { builds: true, plain: [{ kind: 'report', name: 'Every_Lead', label: 'x', body: {} }] },
  save_design: { builds: true, about: ({ view }) => [{ kind: 'listView', name: `Lead.${view}`, label: 'Taken', body: { filterScope: 'Everything', columns: ['LastName'] }, version: 1 }] },
  activate_design: { builds: true, about: ({ view }) => [{ kind: 'listView', name: `Lead.${view}`, on: false }] },
  test_automation: { builds: true, about: ({ ids }) => [{ name: 'Look_At_Record', inputs: { recordId: ids.lead } }, { name: 'Look_At_Record', record: { id: ids.lead } }] },
  list_history: { builds: true, plain: [{}, { kind: 'listView' }, { object: LEAD }] },
  restore_version: { builds: true, about: ({ view }) => [{ kind: 'listView', name: `Lead.${view}`, version: 1 }] },
  move_to_recycle_bin: { builds: true, about: ({ view }) => [{ kind: 'listView', name: `Lead.${view}`, person_agreed: true }] },
  search_records: {
    plain: [{ object: LEAD }, { object: 'Opportunity', sort_by: 'Amount' }, { object: 'Task', fields: ['Subject', 'Who.Name'] }], finds: true,
    about: ({ bait, ids, mail }) => [{ object: LEAD, words: bait }, { object: LEAD, filters: [{ field: 'Email', operator: 'equals', value: mail }] }, { object: LEAD, filters: [{ field: 'Id', operator: 'equals', value: ids.lead }] }],
  },
  get_record: { finds: true, about: ({ ids }) => [{ object: LEAD, id: ids.lead }, { object: 'Opportunity', id: ids.opportunity }, { object: 'Task', id: ids.task }] },
  create_records: { about: ({ ids }) => [{ object: 'Task', records: [{ Subject: 'Hung on', WhoId: ids.lead }] }] },
  update_record: { about: ({ ids }) => [{ object: LEAD, id: ids.lead, values: { Title: 'Changed by a program' } }, { object: 'Task', id: ids.task, values: { Subject: 'Changed by a program' } }] },
  run_report: { plain: [{ name: 'Every_Lead' }, { name: 'Every_Opportunity' }] },
};

it('every tool of the AI connection is described here', () => {
  expect(Object.keys(TOOL_ROWS).sort()).toEqual(TOOLS.map(({ name }) => name).sort());
  expect(TOOLS.filter(({ builds }) => builds).map(({ name }) => name).sort(), 'The tools that say they are only for a person who may build').toEqual(Object.entries(TOOL_ROWS).filter(([, row]) => row.builds).map(([name]) => name).sort());
});

describe.skipIf(!JOINED)(`an AI program with a person's key${WAITS}`, { timeout: 300_000 }, () => {
  let world: TeamWorld;
  beforeAll(async () => { world = await teamWorld(); }, 600_000);
  afterAll(async () => {
    vi.unstubAllGlobals();
    await world?.close();
  });

  /** Runs a tool as somebody's AI program: the connection's own requests, brought to the server with the key. */
  const use = async (visitor: Visitor, name: string, input: object): Promise<string> => {
    vi.stubGlobal('fetch', async (address: string, { method = 'GET', body }: { method?: string; body?: string } = {}) => {
      const { status, bytes, headers } = await visitor.ask(method, address.replace(URL, ''), body === undefined ? undefined : JSON.parse(body));
      return new Response(status === 204 ? null : new Uint8Array(bytes), { status, headers: { 'content-type': String(headers['content-type'] ?? '') } });
    });
    try {
      return wordsOf(await TOOLS.find((tool) => tool.name === name)!.run(input, { version: '1.0.0', program: connect(URL, () => 'Test Client'), told: new Set() }));
    } catch (error) {
      return `Refused: ${wordsOfError(error)}`;
    }
  };

  describe.each(ROUTES.filter((row) => !row.apart).map((row) => [row.route, row] as const))('%s', (_, row) => {
    it('gives a program no more than its person gets', async () => {
      const closed = refusalForAi({ method: methodOf(row) as 'GET', path: patternOf(row) }, 'records') !== null;
      const faults = [...await walk(world, row, ['ma', 'a1', 'b2'], { ai: true })];
      if (closed) {
        const me = world.targets.admin;
        for (const ask of row.plain?.(me, world) ?? row.closed?.(me, me, world) ?? []) {
          const { status } = await send(world.ai.admin, methodOf(row), ask);
          if (status !== 403) faults.push(`The program of an admin gets ${status} from ${row.route}, which is closed to every program.`);
        }
      }
      noFaults([...faults, ...world.leaks()]);
    });
  });

  it('reaches no page about people, roles, sharing, sessions, keys, the office, backups or the log, also not an admin\'s', () => {
    const team = ROUTES.filter(({ route }) => route.includes(' /team/'));
    expect(team.length).toBeGreaterThan(20);
    expect(team.filter((row) => refusalForAi({ method: methodOf(row) as 'GET', path: patternOf(row) }, 'records') === null).map(({ route }) => route)).toEqual([]);
  });

  it.each(Object.entries(TOOL_ROWS))('the tool %s gives each person what is theirs, and nothing else', async (name, { about, plain = [], finds, builds }) => {
    let before = await everything(world);
    for (const who of ACTIVE) {
      const visitor = world.ai[who];
      const words: string[] = [];
      for (const input of plain) {
        const said = await use(visitor, name, input);
        words.push(said);
        if (!builds) expect(said, `${who}: ${name} ${JSON.stringify(input)}`).not.toMatch(/^Refused/);
      }
      for (const p of about ? PEOPLE : []) {
        // A list view and a template are a person's own; a lead is also there for those above them.
        if (readersOf(builds && name !== 'test_automation' ? 'mine' : 'secret', p).has(who)) continue;
        const [theirs, ghosts] = [about!(world.targets[p]), about!(world.nobody)];
        for (const [i, input] of theirs.entries()) {
          const [one, two] = [await use(visitor, name, input), await use(visitor, name, ghosts[i]!)];
          words.push(one);
          expect(alike(one, world.targets[p]), `${who} asks ${name} about ${p}: ${JSON.stringify(input)}`).toBe(alike(two, world.nobody));
        }
      }
      for (const text of words) expect(wordsIn(text, who), `${who}: ${name} says ${text.slice(0, 300)}`).toEqual([]);
      if (finds) for (const input of about!(world.targets[who])) expect(await use(visitor, name, input), `${who}: ${name} ${JSON.stringify(input)}`).toContain(wordOf('secret', who));
      const after = await everything(world);
      expect(trespasses(before, after, who, world)).toEqual([]);
      before = after;
    }
    noFaults(world.leaks());
  }, 300_000);

  it('tells a person who may not build so, with who can, and names only what their own pages show', async () => {
    const [rep, other, admin] = [world.ai.a1, world.ai.a2, world.ai.admin];
    const start = await use(rep, 'get_started', {});
    expect(start).toContain("This person can't build");
    expect(start).toContain('An admin of the team can');
    expect(await use(admin, 'get_started', {})).not.toContain("This person can't build");
    for (const [name, { builds, plain: [input] = [] }] of Object.entries(TOOL_ROWS)) if (builds && input && !('label' in input && input.label === '')) expect(await use(rep, name, input), name).toMatch(/^Refused: Only somebody who may use the App Builder can do this\. An admin of the team can/);
    expect(await use(rep, 'open_link', { to: 'app_builder' })).toMatch(/^Refused: This person can't open the App Builder\. An admin of the team can/);
    expect(await use(admin, 'open_link', { to: 'app_builder' })).toBe(`${URL}/builder`);

    // Boats are closed to the second rep and open to the first.
    expect(await use(rep, 'describe_object', {})).toContain('"Boat__c"');
    expect(await use(other, 'describe_object', {})).not.toMatch(/boat/i);
    for (const [name, input] of [['describe_object', {}], ['open_link', { to: 'list' }]] as const) {
      expect((await use(other, name, { ...input, object: 'Boat__c' })).replaceAll('Boat', 'Ghost'), name).toBe(await use(other, name, { ...input, object: 'Ghost__c' }));
    }
    // So is the app about them.
    expect(await use(rep, 'list_apps', {})).toContain('Harbor');
    for (const name of ['list_apps', 'get_started']) expect(await use(other, name, {}), name).not.toMatch(/harbor|boat/i);
    expect((await use(other, 'open_link', { to: 'app', name: 'Harbor' })).replaceAll('Harbor', 'Ghost')).toBe(await use(other, 'open_link', { to: 'app', name: 'Ghost' }));

    // Their links open, and what isn't there is no link.
    expect(await use(rep, 'open_link', { to: 'list', object: LEAD })).toMatch(new RegExp(`^${URL}/\\S+/o/Lead/list$`));
    expect(await use(rep, 'open_link', { to: 'report', name: 'Every_Lead' })).toMatch(new RegExp(`^${URL}/\\S+/r/Report/Every_Lead/view$`));
    expect(await use(rep, 'open_link', { to: 'report', name: 'every lead' })).toMatch(/^Refused: .*Did you mean Every_Lead\?/);
    expect(await use(rep, 'open_link', { to: 'app', name: 'Nowhere' })).toMatch(/^Refused: There is no app/);
  });

  describe('the key', () => {
    const statusOf = async (visitor: Visitor, path = '/ai/plan'): Promise<number> => (await visitor.ask('GET', path)).status;

    it('goes by the switch of its own person, and nobody else\'s', async () => {
      await world.as.a1.must('PUT', '/ai', { mode: 'off' });
      expect([await statusOf(world.ai.a1), await statusOf(world.ai.a2), await statusOf(world.ai.ma)]).toEqual([403, 200, 200]);
      await world.as.a1.must('PUT', '/ai', { mode: 'build' });
      expect((await world.ai.a1.ask('POST', '/query', { object: 'Lead', fields: ['Id'] })).status).toBe(403);
      expect((await world.as.a2.must('GET', '/ai')).mode).toBe('records');
      await world.as.a1.must('PUT', '/ai', { mode: 'records' });
      expect(await statusOf(world.ai.a1)).toBe(200);
    });

    it('gives a program nothing more when the program doesn\'t say that it is one', async () => {
      const lead = world.targets.b1.ids.spare;
      const as = world.ai.b1;
      const quiet = { 'x-ai': '', 'x-ai-client': '' };
      for (const [method, path] of [['DELETE', `/records/Lead/${lead}`], ['GET', '/team/sessions'], ['POST', '/data/exports/full'], ['GET', '/session']] as const) {
        const { status } = await as.ask(method, path, undefined, quiet);
        expect([401, 403], `${method} ${path} gave ${status}`).toContain(status);
      }
      expect((await world.as.b1.ask('GET', `/records/Lead/${lead}`)).status).toBe(200);
    });

    it('is needed: a program that has only the cookies of a person\'s browser gets nothing', async () => {
      const { status } = await world.as.b1.ask('POST', '/query', { object: 'Lead', fields: ['Id'] }, { 'x-ai': '1', 'x-ai-client': 'Without a key' });
      expect([401, 403]).toContain(status);
    });

    it('goes alone: together with the cookies of a browser nothing is answered', async () => {
      const { key } = await world.as.b1.must<{ key: string }>('POST', '/team/ai-keys', { label: 'Beside the cookies', ...proofOf(world.server, world.passes.b1) });
      expect(await statusOf(world.visitor('b1', key))).toBe(200);
      const { status } = await world.as.b1.ask('GET', '/session', undefined, { authorization: `Bearer ${key}` });
      expect(status).toBe(401);
    });

    it('is shown once, in no list, and is worth nothing from the moment it is taken back', async () => {
      const { key, row } = await world.as.b2.must<{ key: string; row: AiKeyRow }>('POST', '/team/ai-keys', { label: 'For a while', ...proofOf(world.server, world.passes.b2) });
      const program = world.visitor('b2', key);
      expect(await statusOf(program)).toBe(200);
      const rows = await world.as.b2.must<readonly AiKeyRow[]>('GET', '/team/ai-keys');
      expect(rows.map(({ id }) => id)).toContain(row.id);
      expect(JSON.stringify(rows)).not.toContain(key);
      expect((await world.as.a1.ask('DELETE', `/team/ai-keys/${row.id}`)).status).toBe(404);
      expect(await statusOf(program)).toBe(200);
      await world.as.b2.must('DELETE', `/team/ai-keys/${row.id}`);
      expect(await statusOf(program), 'The first answer says that the key is not known.').toBe(401);
      for (const { route } of ROUTES.filter((r) => refusalForAi({ method: methodOf(r) as 'GET', path: patternOf(r) }, 'records') === null)) {
        const [method, path] = route.split(' ') as [string, string];
        // A program that goes on asking with the key is told after a while to wait: refused all the same.
        expect([401, 429], route).toContain((await program.ask(method, path.replace(/:\w+/g, 'Lead'), method === 'GET' ? undefined : {})).status);
      }
      for (const { name } of TOOLS) expect(wordsIn(await use(program, name, TOOL_ROWS[name]!.plain?.[0] ?? TOOL_ROWS[name]!.about!(world.targets.b2)[0]!), 'stranger'), name).toEqual([]);
      expect(await statusOf(world.ai.b2), 'The person\'s other key goes on.').toBe(200);
    });

    it('of somebody who was switched off is worth nothing', async () => {
      expect(await statusOf(world.ai.off)).toBe(401);
    });
  });
});

/** An answer without the names of what was asked for. */
function alike(text: string, { ids, bait, mail, view, template }: Target): string {
  return [...Object.values(ids), mail, bait, view, template].filter((name) => name.length > 3).sort((a, b) => b.length - a.length).reduce((rest, name) => rest.replaceAll(name, '*'), text);
}
