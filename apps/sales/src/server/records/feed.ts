import type { FilterItem, RunContext } from '@sales-suite/platform';
import type { FeedPost, FeedView, RecordView } from '@sales-suite/platform/api';
import { BadInput, notFound, Refusal } from '@sales-suite/app-builder';
import { cleanHtml, textOfHtml } from '../core/clean-html.js';
import { mustOpen } from '../files/files.js';
import type { SalesCall } from '../http/route.js';
import { followedBy } from './following.js';

const PAGE = 20;
/** Sorting by what happened to a post, and searching, look at this many of the newest posts. */
const LOOKED_AT = 500;
const POST_FIELDS = ['ParentId', 'Type', 'Body', 'CreatedById', 'CreatedDate'];

const own = ({ core, user, ctx }: SalesCall): RunContext => core.platform.context(user, 'job', ctx.db);

/** What a post or comment says, already cleaned; one with neither words nor a picture is refused. */
function said({ body }: SalesCall): string {
  const html = cleanHtml(body.text('html', { max: 100_000 }));
  if (textOfHtml(html) === '' && !html.includes('<img')) throw new BadInput('Write something first.');
  return html;
}

export interface FeedAsk { readonly from: 'everyone' | 'followed'; readonly sort: 'latest' | 'activity' | 'top'; readonly show: 'all' | 'posts' | 'polls'; readonly text: string; readonly before: string | null }
export function feedAsk({ query }: SalesCall): FeedAsk {
  return {
    from: query.oneOf('from', ['everyone', 'followed'] as const, 'everyone'), sort: query.oneOf('sort', ['latest', 'activity', 'top'] as const, 'latest'), show: query.oneOf('show', ['all', 'posts', 'polls'] as const, 'all'),
    text: query.text('q', { max: 200, fallback: '' }).trim().toLowerCase(), before: query.textOrNull('before', 40),
  };
}

/** `all` gives the posts of every record; from `followed`, those on what the person follows or on their own page, and those they wrote. */
export async function feedOf(call: SalesCall, recordId: string, { from: whose, sort, show, text, before }: FeedAsk): Promise<FeedView> {
  if (recordId !== 'all') await mustOpen(call, recordId);
  const plain = sort === 'latest' && text === '';
  if (before !== null && !(plain ? !Number.isNaN(Date.parse(before)) : /^\d{1,3}$/.test(before))) throw new BadInput('"before" must be what the last answer gave.');
  const theirs: FilterItem[] = whose === 'followed'
    ? [{ field: 'ParentId', operator: 'in', value: [call.user.id, ...await followedBy(call)] }, { field: 'CreatedById', operator: 'equals', value: call.user.id }] : [];
  const filters: FilterItem[] = [
    ...theirs, ...(recordId === 'all' ? [] : [{ field: 'ParentId', operator: 'equals', value: recordId } as const]), ...(plain && before ? [{ field: 'CreatedDate', operator: 'lessThan', value: before } as const] : []),
    ...(show === 'all' ? [] : [{ field: 'Type', operator: show === 'polls' ? 'equals' : 'notEqual', value: 'PollPost' } as const]),
  ];
  const { records } = await call.views.query({
    object: 'FeedItem', fields: POST_FIELDS, sort: [{ field: 'CreatedDate', direction: 'desc' }], limit: plain ? PAGE + 1 : LOOKED_AT, filters,
    ...(theirs.length > 0 && { logic: ['(1 OR 2)', ...filters.slice(2).map((_, i) => String(i + 3))].join(' AND ') }),
  });
  if (!plain) {
    const from = Number(before ?? 0);
    const found = await ranked(call, records.filter((r) => text === '' || textOfHtml(String(r.values['Body'] ?? '')).toLowerCase().includes(text)), sort);
    return { posts: await posts(call, found.slice(from, from + PAGE)), more: found.length > from + PAGE ? String(from + PAGE) : null };
  }
  const page = records.slice(0, PAGE);
  return { posts: await posts(call, page), more: records.length > PAGE ? String(page.at(-1)!.values['CreatedDate']) : null };
}

/** By the last comment, or by likes and comments together; the newer post first where that is the same. */
async function ranked({ ctx }: SalesCall, items: readonly RecordView[], sort: FeedAsk['sort']): Promise<readonly RecordView[]> {
  if (sort === 'latest') return items;
  const { rows } = await ctx.db.query<{ id: string; last: Date | string; score: number }>(
    `SELECT f.id, GREATEST(f.createddate, max(c.createddate)) AS last, (count(c.id) + (SELECT count(*) FROM crm_feed_likes l WHERE l.item_id = f.id))::int AS score
     FROM o_feeditem f LEFT JOIN o_feedcomment c ON c.feeditemid = f.id AND NOT c.isdeleted WHERE f.id = ANY($1::text[]) GROUP BY f.id, f.createddate`, [items.map((i) => i.id)]);
  const rank = new Map(rows.map((r) => [r.id, sort === 'top' ? r.score : new Date(r.last).getTime()]));
  return [...items].sort((a, b) => rank.get(b.id)! - rank.get(a.id)!);
}

async function posts({ ctx, user, views }: SalesCall, items: readonly RecordView[]): Promise<readonly FeedPost[]> {
  if (items.length === 0) return [];
  const ids = items.map((i) => i.id);
  const comments = await views.query({
    object: 'FeedComment', fields: ['FeedItemId', 'CommentBody', 'CreatedById', 'CreatedDate'], filters: [{ field: 'FeedItemId', operator: 'in', value: ids }], sort: [{ field: 'CreatedDate', direction: 'asc' }], limit: 2000,
  });
  const { rows: likes } = await ctx.db.query<{ item_id: string; likes: number; liked: boolean }>(
    'SELECT item_id, count(*)::int AS likes, bool_or(user_id = $2::text) AS liked FROM crm_feed_likes WHERE item_id = ANY($1::text[]) GROUP BY item_id', [ids, user.id]);
  const { rows: choices } = await ctx.db.query<{ item_id: string; choice: number; label: string; votes: number; mine: boolean }>(
    `SELECT p.item_id, p.choice, p.label, count(v.user_id)::int AS votes, COALESCE(bool_or(v.user_id = $2::text), false) AS mine
     FROM crm_feed_polls p LEFT JOIN crm_feed_votes v USING (item_id, choice) WHERE p.item_id = ANY($1::text[]) GROUP BY p.item_id, p.choice, p.label ORDER BY p.item_id, p.choice`, [ids, user.id]);

  const entry = ({ id, values, display }: RecordView, body: string) =>
    ({ id, by: display['CreatedById'] ?? '', at: String(values['CreatedDate']), html: cleanHtml(String(values[body] ?? '')), mine: values['CreatedById'] === user.id });
  const objects = await views.schemas.objects();
  return items.map((item) => {
    const liked = likes.find((l) => l.item_id === item.id);
    const poll = choices.filter((c) => c.item_id === item.id);
    const parent = String(item.values['ParentId'] ?? '');
    const object = objects.find((o) => parent.startsWith(o.keyPrefix))?.name;
    return {
      ...entry(item, 'Body'), likes: liked?.likes ?? 0, liked: liked?.liked ?? false,
      comments: comments.records.filter((c) => c.values['FeedItemId'] === item.id).map((c) => entry(c, 'CommentBody')),
      poll: poll.length === 0 ? null : { choices: poll.map((c) => ({ id: String(c.choice), text: c.label, votes: c.votes })), myChoice: poll.find((c) => c.mine)?.choice.toString() ?? null },
      // A post on one's own profile names its writer once.
      record: object && parent && parent !== item.values['CreatedById'] ? { object, id: parent, name: item.display['ParentId'] ?? '' } : null,
    };
  });
}

async function one(call: SalesCall, id: string): Promise<FeedPost> {
  const post = await call.views.get('FeedItem', id, POST_FIELDS);
  return (await posts(call, [post]))[0]!;
}

export async function addPost(call: SalesCall, recordId: string): Promise<FeedPost> {
  const { core, body } = call;
  await mustOpen(call, recordId);
  const html = said(call);
  const type = body.oneOf('type', ['text', 'poll'] as const, 'text');
  const choices = type === 'poll' ? body.texts('pollChoices', { max: 10, length: 200 }).map((c) => c.trim()).filter((c) => c !== '') : [];
  if (type === 'poll' && choices.length < 2) throw new BadInput('A poll needs at least two choices.');
  const id = await core.platform.records.transaction(own(call), async (tx) => {
    const post = await core.platform.records.create(tx, 'FeedItem', { ParentId: recordId, Type: type === 'poll' ? 'PollPost' : 'TextPost', Body: html });
    for (const [i, label] of choices.entries()) await tx.db.query('INSERT INTO crm_feed_polls (item_id, choice, label) VALUES ($1, $2, $3)', [post.id, i + 1, label]);
    return post.id;
  });
  return one(call, id);
}

export async function addComment(call: SalesCall, postId: string): Promise<FeedPost> {
  await one(call, postId);
  await call.core.platform.records.create(own(call), 'FeedComment', { FeedItemId: postId, CommentBody: said(call) });
  return one(call, postId);
}

export async function like(call: SalesCall, postId: string, liked: boolean): Promise<FeedPost> {
  const { ctx, user } = call;
  await one(call, postId);
  if (liked) await ctx.db.query('INSERT INTO crm_feed_likes (item_id, user_id, at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [postId, user.id, ctx.now.toISOString()]);
  else await ctx.db.query('DELETE FROM crm_feed_likes WHERE item_id = $1 AND user_id = $2', [postId, user.id]);
  return one(call, postId);
}

/** One vote each; a second one changes the first. */
export async function vote(call: SalesCall, postId: string): Promise<FeedPost> {
  const { ctx, user, body } = call;
  const post = await one(call, postId);
  const choice = body.text('choiceId', { max: 10 });
  if (!post.poll?.choices.some((c) => c.id === choice)) throw notFound('This choice');
  await ctx.db.query('INSERT INTO crm_feed_votes (item_id, user_id, choice) VALUES ($1, $2, $3) ON CONFLICT (item_id, user_id) DO UPDATE SET choice = excluded.choice', [postId, user.id, Number(choice)]);
  return one(call, postId);
}

export async function removePost(call: SalesCall, postId: string): Promise<void> {
  await one(call, postId);
  // The record below is deleted as the server: a post is its writer's, and an admin's.
  if (!(await call.core.gate.within(call.ctx, 'FeedItem', [postId], 'delete')).has(postId)) throw new Refusal(403, 'Only the person who wrote a post can delete it.');
  await call.core.platform.records.remove(own(call), 'FeedItem', postId);
}
