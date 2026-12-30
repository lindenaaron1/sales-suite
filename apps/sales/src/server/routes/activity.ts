import type { Favorite } from '@sales-suite/platform/api';
import { BadInput, Input } from '@sales-suite/app-builder';
import { addFile, filesOf, openFile, removeFile } from '../files/files.js';
import { isWaiting, uploadedFile } from '../files/parts.js';
import { FileAnswer, routesFor, type SalesCall } from '../http/route.js';
import { conversionSettings, convertLead } from '../records/convert.js';
import { writeEmail } from '../records/emails.js';
import { addComment, addPost, feedAsk, feedOf, like, removePost, vote } from '../records/feed.js';
import { timeline, timelineFilter } from '../records/timeline.js';

/** `/sales/r/Lead/00Q.../view` is a record, `/sales/o/Room__c/list` a page of an object; in an app of its own, `/apps/Rooms/o/Room__c/list`. */
const PLACE = /^\/(?:apps\/)?[\w-]+\/([ro])\/(\w+)(?:\/(\w+))?/;

/** `hidden` are those of records and objects that are in a recycle bin; they show again after Undelete. */
async function keptFavorites({ core, ctx, user, views }: SalesCall): Promise<{ readonly shown: readonly Favorite[]; readonly hidden: readonly Favorite[] }> {
  const { rows } = await ctx.db.query<{ items: readonly Favorite[] }>('SELECT items FROM crm_favorites WHERE user_id = $1', [user.id]);
  const items = (rows[0]?.items ?? []).map((item) => ({ item, place: PLACE.exec(item.href) }));
  if (!items.some(({ place }) => place)) return { shown: items.map(({ item }) => item), hidden: [] };
  const objects = new Set((await core.platform.records.objects()).map((o) => o.name));
  const wanted = new Map<string, string[]>();
  for (const { place } of items) if (place?.[1] === 'r' && place[3] && objects.has(place[2]!)) wanted.set(place[2]!, [...(wanted.get(place[2]!) ?? []), place[3]]);
  // A record that can't be looked up counts as there, so one failure doesn't empty the menu.
  const there = new Set((await Promise.all([...wanted].map(([object, ids]) => views.byIds(object, ids, ['Id']).then((rs) => rs.map((r) => r.id), () => ids)))).flat());
  const shows = ({ place }: (typeof items)[number]): boolean => {
    if (!place) return true;
    const [, page, object, id] = place;
    // Reports and dashboards have such addresses too, and are no objects of their own.
    if (!objects.has(object!)) return !object!.endsWith('__c');
    return page === 'o' || !id || there.has(id);
  };
  return { shown: items.filter(shows).map(({ item }) => item), hidden: items.filter((i) => !shows(i)).map(({ item }) => item) };
}

async function saveFavorites(call: SalesCall): Promise<readonly Favorite[]> {
  const { ctx, user, body } = call;
  const items = body.list('favorites', (item): Favorite => {
    const from = new Input(item, '"favorites"');
    const href = from.text('href', { max: 1000 });
    if (!/^\/(?![/\\])/.test(href)) throw new BadInput('A favorite is a page of Sales Suite.');
    return { id: from.text('id', { max: 200 }), label: from.text('label'), kind: from.text('kind', { max: 80 }), href, icon: from.text('icon', { max: 80, fallback: '' }) };
  });
  // The browser sends the list it shows, so the hidden ones are added again.
  const { hidden } = await keptFavorites(call);
  const all = [...items, ...hidden.filter((h) => !items.some((i) => i.href === h.href))];
  await ctx.db.query('INSERT INTO crm_favorites (user_id, items) VALUES ($1, $2::jsonb) ON CONFLICT (user_id) DO UPDATE SET items = excluded.items', [user.id, JSON.stringify(all)]);
  return (await keptFavorites(call)).shown;
}

export const activityRoutes = routesFor('page', [
  { method: 'GET', path: '/favorites', need: 'in', run: async (call) => (await keptFavorites(call)).shown },
  { method: 'PUT', path: '/favorites', need: 'in', run: saveFavorites },
  { method: 'GET', path: '/leads/convert-settings', need: 'in', run: conversionSettings },
  { method: 'POST', path: '/leads/:id/convert', need: 'in', run: (call) => convertLead(call, call.params.id('id')) },
  {
    method: 'GET', path: '/activities/:recordId', need: 'in',
    run: (call) => timeline(call, call.params.id('recordId'), timelineFilter(call.query.text('filter', { max: 200, fallback: '' })), call.query.int('before', { max: 100_000, fallback: 0 })),
  },
  { method: 'POST', path: '/emails', need: 'in', run: writeEmail },

  { method: 'GET', path: '/files', need: 'in', run: (call) => filesOf(call, call.query.id('recordId')) },
  {
    method: 'POST', path: '/files', need: 'in', upload: true,
    run: async (call) => {
      const file = await uploadedFile(call);
      return isWaiting(file) ? file : addFile(call, file, call.body.idOrNull('recordId'));
    },
  },
  {
    method: 'GET', path: '/files/:id/content', need: 'in',
    run: async (call) => {
      const { bytes, contentType, name } = await openFile(call, call.params.id('id'));
      return new FileAnswer(bytes, contentType, name, 'inline');
    },
  },
  { method: 'DELETE', path: '/files/:id', need: 'in', run: (call) => removeFile(call, call.params.id('id')) },

  {
    method: 'GET', path: '/feed/:recordId', need: 'in',
    run: (call) => {
      const id = call.params.text('recordId', { max: 18 });
      return feedOf(call, id === 'all' ? id : call.params.id('recordId'), feedAsk(call));
    },
  },
  { method: 'POST', path: '/feed/:recordId', need: 'in', run: (call) => addPost(call, call.params.id('recordId')) },
  { method: 'POST', path: '/feed/posts/:id/comments', need: 'in', run: (call) => addComment(call, call.params.id('id')) },
  { method: 'POST', path: '/feed/posts/:id/like', need: 'in', run: (call) => like(call, call.params.id('id'), true) },
  { method: 'DELETE', path: '/feed/posts/:id/like', need: 'in', run: (call) => like(call, call.params.id('id'), false) },
  { method: 'POST', path: '/feed/posts/:id/vote', need: 'in', run: (call) => vote(call, call.params.id('id')) },
  { method: 'DELETE', path: '/feed/posts/:id', need: 'in', run: (call) => removePost(call, call.params.id('id')) },
]);
