import { BadInput, notFound, Refusal } from '@sales-suite/app-builder';
import type { AiView, ChangesView, OwnAppView } from '@sales-suite/platform/api';
import { AI_MODES, aiMode, aiPlan, aiView, MOST_PLAN, saveAiPlan, setAiMode, type AiOf } from '../core/ai.js';
import { isZone } from '../core/clock.js';
import { forgetNotSent, notSent } from '../core/not-sent.js';
import { notify } from '../core/notices.js';
import { colorOf, iconOf, ownApps } from '../core/own-apps.js';
import { keepSetting, ownSettings } from '../core/own-settings.js';
import { deleteSample, sampleThere } from '../core/sample.js';
import { aiNames, aiObjectNames } from '../data/ai-names.js';
import { routesFor, type SalesCall, type SalesRoute } from '../http/route.js';
import { hasApp } from '../pages/apps.js';
import { openChanges } from '../records/names-open.js';
import { writeLog } from '../team/log.js';
import { fullName } from '../team/people.js';
import { keepTeamSetting, TEAM_ZONE } from '../team/state.js';

/** Set once the person has picked a time zone, so that the browser's own does not take its place. */
const ZONE_CHOSEN = 'time-zone-chosen';

async function saveZone({ core, ctx, body, user, team }: SalesCall): Promise<{ readonly timeZone: string }> {
  const [timeZone, chosen] = [body.text('timeZone', { max: 100 }), body.bool('chosen')];
  if (!isZone(timeZone)) throw new BadInput('This time zone is not known.');
  if (team.mode !== 'solo') {
    // A team has one time zone. A page that only tells where its browser is changes nothing, or the last one to open would set the clock for all.
    if (!chosen) return { timeZone: user.timeZone };
    if (!user.rights.all) throw new Refusal(403, 'Only an admin chooses the time zone of the team.');
    await keepTeamSetting(ctx.db, TEAM_ZONE, timeZone);
    return { timeZone };
  }
  if (!chosen && (await ownSettings(ctx))[ZONE_CHOSEN] === true) return { timeZone: user.timeZone };
  if (user.values['TimeZoneSidKey'] !== timeZone) await core.platform.records.update(core.platform.context(user, 'job', ctx.db), 'User', user.id, { TimeZoneSidKey: timeZone });
  if (chosen) await keepSetting(ctx, ZONE_CHOSEN, true);
  return { timeZone };
}


/** With `since` it waits until something changes; without it, it only tells where the count stands. */
async function changes(call: SalesCall): Promise<ChangesView> {
  const { core, query, gone } = call;
  if (!query.has('since')) return { version: await core.changes.version(), designs: [] };
  const { version, designs } = await core.changes.after(query.int('since', { min: 0, max: Number.MAX_SAFE_INTEGER }), gone);
  return { version, designs: await openChanges(call, designs) };
}

/** The apps made in the App Builder that are on for the person. */
const appsOf = async ({ core, ctx, user }: SalesCall): Promise<readonly OwnAppView[]> =>
  (await ownApps(core.platform, ctx)).filter((app) => hasApp(user, app.name)).map(({ id, name, label, body }) => ({ id, name, label, icon: iconOf(body), color: colorOf(body), description: body.description ?? '' }));

/** Whose AI connection a request is about: in a team each person's own, otherwise the program's one. */
const aiOf = ({ team, user }: SalesCall): AiOf => (team.mode === 'solo' ? null : user.id);

/** What concerns the program as a whole. `command`: how an AI program connects to it. */
export function programRoutes(command: AiView['command']): readonly SalesRoute[] {
  return routesFor('page', [
    { method: 'GET', path: '/apps/own', need: 'in', run: appsOf },
    { method: 'GET', path: '/changes', need: 'in', run: changes },
    // An AI program that asks is connected already, and the paths of this computer are not its business.
    { method: 'GET', path: '/ai', need: 'in', run: (call) => aiView(call.ctx.db, call.ctx.user.through === 'AI' ? null : command, aiOf(call)) },
    {
      method: 'PUT', path: '/ai', need: 'in',
      run: async (call) => {
        const { ctx, team, user, visit } = call;
        const mode = call.body.oneOf('mode', AI_MODES);
        const before = await aiMode(ctx.db, aiOf(call));
        await setAiMode(ctx.db, mode, aiOf(call));
        // In a team a program with one of the person's keys reads and changes records from now on: the log has a line, and the
        // person finds it behind the bell, in case it was somebody else at their computer.
        if (team.mode !== 'solo' && mode === 'records' && before !== 'records') {
          await writeLog(ctx.db, { at: ctx.now, who: user.id, what: 'person-changed', text: `${fullName(user.values) || 'Somebody'} opened their records to AI programs that have one of their keys.`, address: visit.address });
          await notify(ctx.db, ctx.now, {
            userId: user.id, title: 'AI programs can work with your records now', href: '/settings/ai',
            text: `That was switched on at ${visit.device}, from the address ${visit.address}. A program with one of your keys reads and changes the records that you can. If that wasn't you, switch it back under Settings, AI connection, cancel your keys there and change your password.`,
          });
        }
        return aiView(ctx.db, command, aiOf(call));
      },
    },
    { method: 'GET', path: '/ai/asks', need: 'in', run: async ({ core, user }) => core.asks.waiting(user.id, core.now()) },
    {
      method: 'POST', path: '/ai/asks', need: 'in',
      run: async ({ core, user, body }) => {
        core.asks.answer(user.id, body.int('id', { min: 1, max: Number.MAX_SAFE_INTEGER }), body.bool('yes'), core.now());
        return core.asks.waiting(user.id, core.now());
      },
    },
    { method: 'GET', path: '/ai/names', need: 'in', run: aiNames },
    {
      method: 'GET', path: '/ai/names/:object', need: 'object:see',
      run: async (call) => {
        const object = call.params.name('object');
        if (!(await call.views.schemas.has(object))) throw notFound('This object');
        return aiObjectNames(call, object);
      },
    },
    { method: 'GET', path: '/ai/plan', need: 'in', run: (call) => aiPlan(call.ctx.db, aiOf(call)) },
    { method: 'PUT', path: '/ai/plan', need: 'in', run: (call) => saveAiPlan(call.ctx.db, call.body.text('text', { max: MOST_PLAN }), aiOf(call)) },
    { method: 'GET', path: '/sample-data', need: 'in', run: ({ core, ctx }) => sampleThere(core, ctx) },
    { method: 'DELETE', path: '/sample-data', need: 'admin', run: ({ core, ctx }) => deleteSample(core, ctx) },
    { method: 'GET', path: '/not-sent', need: 'in', run: notSent },
    { method: 'DELETE', path: '/not-sent', need: 'in', run: forgetNotSent },
    { method: 'PUT', path: '/time-zone', need: 'in', run: saveZone },
  ]);
}
