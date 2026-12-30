import { useRef, useState } from 'react';
import { textOf } from '../../../../packages/platform/src/page-engine/index.js';
import { PartOfPage, usePart, useUnsaved } from '../../lib/unsaved';
import { Avatar, Button, ButtonIcon, Card, Combobox, ConfirmModal, Icon, InlineAlert, Input, MenuButton, RichText, RichTextEditor, SearchInput, Tabs, timeAgo, useToast } from '../../ui';
import { messageOf, withQuery, type FeedPost, type FeedView } from '../api/client';
import { useChanges, useCrm, useFormCrm, useLoad, useSession, useTellChanges } from '../api/context';
import { useLinks } from '../nav/context';
import { usePage } from '../page/context';
import type { ComponentProps, DrawnComponent } from '../page/types';
import { Answer } from '../ui/Stencil';

const FEED = 'FeedItem';
const hasWords = (html: string): boolean => html.replace(/<[^>]*>|&nbsp;/g, '').trim() !== '';
const TOOLS = ['bold', 'italic', 'underline', 'strikethrough', 'bulletedList', 'numberedList', 'link', 'clear'] as const;

/** Post and Poll. Posts go on the record, or on the person's own page. */
function Publisher({ recordId }: { readonly recordId: string }) {
  /** Goes up with each post, when the box is empty again. */
  const [round, setRound] = useState(0);
  const crm = useFormCrm(round);
  const tell = useTellChanges();
  const toast = useToast();
  const [kind, setKind] = useState('text');
  const [html, setHtml] = useState('');
  const [choices, setChoices] = useState<readonly string[]>(['', '']);
  const [busy, setBusy] = useState(false);
  useUnsaved(hasWords(html) || choices.some((c) => c.trim() !== ''));
  const share = async (): Promise<void> => {
    setBusy(true);
    try {
      await crm.post(recordId, { html, type: kind === 'poll' ? 'poll' : 'text', ...(kind === 'poll' && { pollChoices: choices.map((c) => c.trim()).filter(Boolean) }) });
      setRound((n) => n + 1);
      setHtml('');
      setChoices(['', '']);
      tell([{ object: FEED, id: recordId }]);
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    } finally {
      setBusy(false);
    }
  };
  const ready = hasWords(html) && (kind !== 'poll' || choices.filter((c) => c.trim()).length > 1);
  return (
    <Card flush>
      <Tabs label="Publisher" value={kind} onChange={setKind} tabs={[{ id: 'text', label: 'Post' }, { id: 'poll', label: 'Poll' }]} />
      <div className="dl-publisher">
        <RichTextEditor label={kind === 'poll' ? 'Question' : 'Share an update'} hideLabel value={html} onChange={setHtml} tools={[...TOOLS]} minHeight={64} />
        {kind === 'poll' && (
          <div className="dl-poll">
            {choices.map((c, i) => <Input key={i} label={`Choice ${i + 1}`} value={c} maxLength={200} onChange={(v) => setChoices(choices.map((x, n) => (n === i ? v : x)))} />)}
            {choices.length < 10 && <div><Button variant="base" onClick={() => setChoices([...choices, ''])}>Add new choice</Button></div>}
          </div>
        )}
        <div className="dl-publisher-foot"><Button variant="brand" disabled={busy || !ready} onClick={() => void share()}>{kind === 'poll' ? 'Ask' : 'Share'}</Button></div>
      </div>
    </Card>
  );
}

function Post({ post, onChange, onRemove }: { readonly post: FeedPost; readonly onChange: (post: FeedPost) => void; readonly onRemove: () => void }) {
  /** Goes up with each comment, when the box is closed again. */
  const [round, setRound] = useState(0);
  const crm = useFormCrm(round);
  const links = useLinks();
  const toast = useToast();
  const [answer, setAnswer] = useState<string | null>(null);
  useUnsaved(answer !== null && hasWords(answer));
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<FeedPost>): Promise<boolean> => {
    setBusy(true);
    try {
      onChange(await work());
      return true;
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const votes = post.poll?.choices.reduce((n, c) => n + c.votes, 0) ?? 0;
  return (
    <article className="slds-card dl-post" aria-label={`Post by ${post.by}`}>
      <div className="dl-post-by">
        <Avatar name={post.by} size="small" />
        <div><b>{post.by}</b>{post.record && <> on <a href={links.record(post.record.object, post.record.id)}>{post.record.name}</a></>}<div className="dl-none">{timeAgo(Date.parse(post.at))}</div></div>
        {post.mine && <MenuButton label="More actions" icon="utility:down" variant="bare" size="x-small" items={[{ id: 'delete', label: 'Delete', onSelect: onRemove }]} />}
      </div>
      <RichText html={post.html} />
      {post.poll && (
        <div className="dl-poll" role="group" aria-label="Poll">
          {post.poll.choices.map((c) => (
            <Button key={c.id} disabled={busy} variant={post.poll!.myChoice === c.id ? 'outline-brand' : 'neutral'} onClick={() => void run(() => crm.vote(post.id, c.id))}>
              {c.text}{post.poll!.myChoice && ` · ${votes ? Math.round((c.votes / votes) * 100) : 0}%`}
            </Button>
          ))}
          <span className="dl-none">{votes === 1 ? '1 vote' : `${votes} votes`}</span>
        </div>
      )}
      <div className="dl-post-actions">
        <Button variant="base" icon="utility:like" disabled={busy} onClick={() => void run(() => crm.like(post.id, !post.liked))}>{post.liked ? 'Liked' : 'Like'}{post.likes > 0 && ` (${post.likes})`}</Button>
        <Button variant="base" icon="utility:comments" onClick={() => setAnswer((now) => now ?? '')}>Comment</Button>
      </div>
      {(post.comments.length > 0 || answer !== null) && (
        <div className="dl-comments">
          {post.comments.map((c) => <div key={c.id}><b>{c.by}</b> <span className="dl-none">{timeAgo(Date.parse(c.at))}</span><RichText html={c.html} /></div>)}
          {answer !== null && (
            <>
              <RichTextEditor label="Write a comment" hideLabel value={answer} onChange={setAnswer} tools={[...TOOLS]} minHeight={48} />
              <div className="dl-publisher-foot"><Button variant="brand" disabled={busy || !hasWords(answer)} onClick={() => void run(() => crm.comment(post.id, answer)).then((ok) => { if (!ok) return; setRound((n) => n + 1); setAnswer(null); })}>Comment</Button></div>
            </>
          )}
        </div>
      )}
    </article>
  );
}

const SORTS = [{ value: 'top', label: 'Top Posts' }, { value: 'latest', label: 'Latest Posts' }, { value: 'activity', label: 'Most Recent Activity' }];
const SHOWN = [['all', 'All Updates'], ['posts', 'Posts'], ['polls', 'Polls']] as const;

type From = 'everyone' | 'followed';
const FROM: readonly { readonly value: From; readonly label: string }[] = [{ value: 'followed', label: 'What I Follow' }, { value: 'everyone', label: 'Company Highlights' }];
const EMPTY = {
  record: ['Collaborate here!', 'Here\'s where you write down what happens with this record.'],
  everyone: ['Stay tuned for highlights', 'Posts from everywhere appear here.'],
  followed: ['Nothing followed yet', 'Follow a record, and its posts and changes appear here.'],
} as const;

interface FeedProps { readonly recordId: string; readonly from?: From; readonly onFrom?: (from: From) => void }
function Feed({ recordId, from = 'everyone', onFrom }: FeedProps) {
  const crm = useCrm();
  const toast = useToast();
  const empty = EMPTY[recordId === 'all' ? from : 'record'];
  const [sort, setSort] = useState(recordId !== 'all' ? 'latest' : from === 'followed' ? 'activity' : 'top');
  const [show, setShow] = useState<string>('all');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const ask = async (before?: string): Promise<FeedView> => (await crm.send({ method: 'GET', path: withQuery(`/feed/${encodeURIComponent(recordId)}`, { from, sort, show, q, before }) })).data as FeedView;
  const key = [recordId, sort, show, q].join('|');
  const feed = useLoad(key, () => ask());
  const latest = useRef(key);
  latest.current = key;
  // Another order or filter takes the posts away, and with them a comment that is being written.
  const posts = usePart();
  useChanges([{ object: FEED, id: '*' }], feed.reload);
  const older = async (before: string): Promise<void> => {
    try {
      const next = await ask(before);
      if (latest.current !== key) return;
      feed.set({ posts: [...feed.data?.posts ?? [], ...next.posts], more: next.more });
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    }
  };
  const [removing, setRemoving] = useState<string | null>(null);
  const remove = async (id: string): Promise<void> => {
    setRemoving(null);
    try {
      await crm.deletePost(id);
      if (feed.data) feed.set({ ...feed.data, posts: feed.data.posts.filter((p) => p.id !== id) });
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    }
  };
  return (
    <div className="dl-feed">
      <div className="dl-feed-bar" role="group" aria-label="Feed">
        {onFrom && <Combobox label="Feed" options={FROM} value={from} onChange={(next) => next && posts.ask(() => onFrom(next as From))} />}
        <Combobox label="Sort by:" options={SORTS} value={sort} onChange={(next) => next && posts.ask(() => setSort(next))} />
        <SearchInput label="Search this feed" placeholder="Search this feed..." value={text} loading={feed.loading && q !== ''} onChange={(t) => { setText(t); if (!t && q) posts.ask(() => setQ('')); }} onSearch={(t) => { if (t.trim() !== q) posts.ask(() => setQ(t.trim())); }} />
        <MenuButton label="Filter Feed" icon="utility:filterList" variant="border-filled" items={SHOWN.map(([id, label]) => ({ id, label, checked: id === show, onSelect: () => posts.ask(() => setShow(id)) }))} />
        <ButtonIcon icon="utility:refresh" label="Refresh this feed" variant="border-filled" onClick={feed.reload} />
      </div>
      <PartOfPage part={posts.part}><Answer of={feed}>{({ posts, more }) => (
        <div className="dl-feed">
          {!posts.length && (q || show !== 'all') && <p className="dl-none">No posts match.</p>}
          {!posts.length && !q && show === 'all' && <Card><div className="dl-empty"><Icon name="standard:feed" size="large" /><p>{empty[0]}</p><p className="dl-none">{empty[1]}</p></div></Card>}
          {posts.map((p) => <Post key={p.id} post={p} onRemove={() => setRemoving(p.id)} onChange={(changed) => feed.set({ posts: posts.map((x) => (x.id === changed.id ? changed : x)), more })} />)}
          {more ? <Button onClick={() => void older(more)}>View More</Button> : posts.length > 0 && <p className="dl-none dl-feed-end">End of Feed</p>}
        </div>
      )}</Answer></PartOfPage>
      {removing && <ConfirmModal title="Delete Post" confirmLabel="Delete" destructive onCancel={() => setRemoving(null)} onConfirm={() => void remove(removing)}>Once you delete this post, it&apos;s permanently removed from the feed. Want to delete it?</ConfirmModal>}
    </div>
  );
}

/** The feeds that belong to no record. Each is sorted its own way until someone chooses. */
function SharedFeed({ start }: { readonly start: From }) {
  const [from, setFrom] = useState(start);
  return <Feed key={from} recordId="all" from={from} onFrom={setFrom} />;
}

const MadeUp = ({ children }: { readonly children: string }) => <Card title="Feed" icon="standard:feed"><InlineAlert>{children}</InlineAlert></Card>;

function RecordFeed() {
  const { record, made } = usePage();
  if (!record || made) return <MadeUp>The posts about the record show here.</MadeUp>;
  return <div className="dl-feed"><Publisher recordId={record.id} /><Feed recordId={record.id} /></div>;
}
function ExposedFeed({ component }: ComponentProps) {
  const { record, mode } = usePage();
  const { user } = useSession();
  const type = textOf(component, 'feedType');
  if (mode === 'edit') return <MadeUp>The posts of this feed show here.</MadeUp>;
  if (type === 'UserProfile' || (type === 'Record' && record)) return <Feed recordId={type === 'Record' ? record!.id : user.id} />;
  return <SharedFeed start={type === 'News' ? 'followed' : 'everyone'} />;
}
function PublisherOnly() {
  const { record, mode } = usePage();
  const { user } = useSession();
  return mode === 'edit' ? <MadeUp>People write a post here.</MadeUp> : <Publisher recordId={record?.id ?? user.id} />;
}

export const CHATTER: readonly DrawnComponent[] = [
  { name: 'forceChatter:recordFeedContainer', draw: RecordFeed },
  { name: 'forceChatter:exposedFeed', draw: ExposedFeed },
  { name: 'forceChatter:publisher', draw: PublisherOnly },
];
