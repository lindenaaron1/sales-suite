import { useRef, useState, type RefObject } from 'react';
import type { AiAsk, Favorite, WaitingRun } from '../../../../packages/platform/src/api.js';
import { globalActionsOf } from '../../../../packages/platform/src/page-engine/index.js';
import { usePolled } from '../../app-builder/data/poll';
import { Avatar, Button, formatDateTime, GlobalHeader, GlobalSearch, Icon, iconOr, Popover, useArea, useToast, type Density, type HeaderAction, type MenuEntry, type SearchGroup } from '../../ui';
import { messageOf } from '../api/client';
import { objectNamed, useAllowed, useButtonText, useCrm, useLoad, useSession } from '../api/context';
import { mayPress } from '../../lib/rights';
import { Logo } from '../../shell/Rail';
import { composerOf, useComposers } from '../composers/context';
import { QuestionBox } from '../record/FlowScreens';
import { useNavigation } from '../nav/context';
import { brandOf } from './apps';
import type { PageTitle } from './title';

const NOTICES_EVERY_MS = 60_000;

export interface HeaderProps {
  readonly page: PageTitle;
  readonly path: string;
  readonly favourites: readonly Favorite[];
  readonly onFavourites: (next: readonly Favorite[]) => void;
  readonly density: Density;
  readonly onDensity: (density: Density) => void;
  /** Where the App Builder is; null leaves its entries out. */
  readonly builder: string | null;
}

export function Header(props: HeaderProps) {
  const { page, path, favourites, onFavourites, builder } = props;
  const { app, objects, user } = useSession();
  const { logo } = brandOf(app);
  const words = useButtonText();
  const allowed = useAllowed();
  const globalActions = globalActionsOf(app.body).filter((a) => mayPress(allowed, { type: 'standard', target: a.name }, ''));
  const { open } = useComposers();
  const { go } = useNavigation();
  const crm = useCrm();
  const toast = useToast();
  const { timeZone } = useArea();
  const notices = usePolled('notices', () => crm.notices(), () => true, NOTICES_EVERY_MS);
  const told = notices.data ?? [];
  // Only an admin may answer, so nobody else asks.
  const waiting = usePolled(user.permissions?.includes('users.manage') ? 'waiting' : null, () => crm.flowsWaiting(), () => true, NOTICES_EVERY_MS);
  const held = waiting.data ?? [];
  // What this person's own AI program waits for a yes for.
  const asked = usePolled('ai-asks', () => crm.aiAsks(), () => true, NOTICES_EVERY_MS);
  const asks = asked.data ?? [];
  const [answering, setAnswering] = useState(false);
  const answerAi = async ({ id }: AiAsk, yes: boolean): Promise<void> => {
    setAnswering(true);
    try {
      asked.set(await crm.answerAi(id, yes));
      toast(yes ? { variant: 'success', title: 'Your AI may do this now. Tell it to go on.' } : { variant: 'success', title: 'Your AI will not do this.' });
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    } finally {
      setAnswering(false);
    }
  };
  const answer = async (run: WaitingRun, goOn: boolean): Promise<void> => {
    setAnswering(true);
    try {
      const left = await crm.answerWaiting(run, goOn);
      waiting.set(left);
      if (goOn) toast(left.some((r) => r.id === run.id) ? { variant: 'warning', title: 'Something has changed since you were asked, so please answer again.' } : { variant: 'success', title: 'The automation goes on now.' });
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    } finally {
      setAnswering(false);
    }
  };
  const readUpTo = async (id: string): Promise<void> => {
    try {
      notices.set(await crm.readNotices(id));
    } catch (error) {
      toast({ variant: 'error', title: messageOf(error) });
    }
  };
  const openNotice = (href: string | null): void => {
    setBell(false);
    if (href && /^\/(sales|apps)\//.test(href)) go(href);
    else if (href) window.location.assign(href);
  };
  const [bell, setBell] = useState(false);
  const bellButton = useRef<HTMLButtonElement | null>(null);
  const here = favourites.find((f) => f.href === path);
  const star = (): void => {
    if (here) return onFavourites(favourites.filter((f) => f !== here));
    const icon = objects.find((o) => o.name === page.object)?.icon ?? 'standard:document';
    return onFavourites([{ id: crypto.randomUUID(), label: page.title ?? 'Page', kind: page.object ?? 'page', href: path, icon }, ...favourites]);
  };
  const object = page.object ? objects.find((o) => o.name === page.object) : undefined;
  const gear: readonly MenuEntry[] = builder ? [
    { type: 'header', label: 'Quick Settings' },
    ...(page.page && !page.page.startsWith('Standard_') ? [{ id: 'page', label: object ? `Edit ${object.label} Page` : 'Edit this page', description: 'Change layout and fields.', onSelect: () => window.location.assign(`${builder}/pages/${encodeURIComponent(page.page!)}`) }] : [{ id: 'pages', label: 'Pages', description: 'Make a page of your own.', onSelect: () => window.location.assign(`${builder}/pages`) }]),
    ...(object ? [{ id: 'object', label: `Edit ${object.label} Object`, description: 'Fields, layouts and rules.', onSelect: () => window.location.assign(`${builder}/objects/${encodeURIComponent(object.name)}`) }] : []),
    { id: 'setup', label: 'Open the App Builder', onSelect: () => window.location.assign(builder) },
    { id: 'settings', label: 'Settings', description: 'Your name, time zone and AI connection.', onSelect: () => go('/settings') },
  ] : [];
  const actions: readonly HeaderAction[] = [
    { id: 'favourite', label: here ? 'Remove this page from your favorites' : 'Add this page to your favorites', icon: here ? 'utility:favorite' : 'utility:favorite_alt', pressed: here !== undefined, onPress: star },
    {
      id: 'favourites', label: 'Favorites list', icon: 'utility:down',
      menu: [{ type: 'header', label: 'Favorites' }, ...(favourites.length ? favourites.map((f): MenuEntry => ({ id: f.id, label: f.label, icon: iconOr(f.icon), href: f.href })) : [{ id: 'none', label: 'Star a page to find it here.', disabled: true } as MenuEntry])],
    },
    ...(globalActions.length > 0 ? [{
      id: 'add', label: 'Global Actions', icon: 'utility:add',
      menu: [
        { type: 'header', label: 'GLOBAL ACTIONS' },
        ...globalActions.map((a): MenuEntry => ({ id: a.name, label: words(a.name), icon: iconOr(a.icon), onSelect: () => open(composerOf(a.name)!) })),
      ],
    } satisfies HeaderAction] : []),
    gear.length > 0 ? { id: 'setup', label: 'App Builder', icon: 'utility:setup', menu: gear } : { id: 'setup', label: 'Settings', icon: 'utility:setup', onPress: () => go('/settings') },
    { id: 'bell', label: 'Notifications', icon: 'utility:notification', count: told.filter((n) => !n.read).length + held.length + asks.length, pressed: bell, onPress: (button) => { bellButton.current = button; if (!bell) { notices.reload(); waiting.reload(); asked.reload(); } setBell(!bell); } },
  ];
  return (
    <>
      <GlobalHeader logo={<a className="dl-logo" href="/" title="Sales Suite">{logo ? <img className="dl-app-logo" src={logo} alt="Sales Suite" /> : <Logo />}</a>} search={<Search />} actions={actions} user={<Person {...props} />} />
      {bell && (
        <Popover open anchor={bellButton} title="Notifications" align="end" onClose={() => setBell(false)}>
          {asks.map((ask) => (
            <section key={ask.id} className="dl-held" aria-label="Your AI waits for your answer">
              <QuestionBox text={`${ask.text}\nMay it do this?`} />
              <div className="dl-held-foot"><Button disabled={answering} onClick={() => void answerAi(ask, false)}>No</Button><Button variant="brand" disabled={answering} onClick={() => void answerAi(ask, true)}>Yes, do it</Button></div>
            </section>
          ))}
          {held.map((run) => (
            <section key={run.id} className="dl-held" aria-label="An automation waits for you">
              <QuestionBox text={run.text} />
              <div className="dl-held-foot"><Button disabled={answering} onClick={() => void answer(run, false)}>Don&apos;t delete</Button><Button variant="brand" disabled={answering} onClick={() => void answer(run, true)}>Let it go on</Button></div>
            </section>
          ))}
          {told.length ? (
            <>
              <div className="dl-notices-all"><Button variant="base" onClick={() => void readUpTo(told[0]!.id)}>Mark all as read</Button></div>
              <ul className="dl-rows dl-notices">{told.map((n) => <li key={n.id}><button type="button" className="slds-button dl-notice" onClick={() => openNotice(n.href)}>{!n.read && <span className="slds-indicator_unread" title="unread" />}<b>{n.title}</b><span>{n.text}</span><span className="dl-notice-at">{formatDateTime(n.at, timeZone)}</span></button></li>)}</ul>
            </>
          ) : held.length + asks.length === 0 && <p className="dl-none">You have no notifications.</p>}
        </Popover>
      )}
    </>
  );
}

function Search() {
  const crm = useCrm();
  const session = useSession();
  const { links, go } = useNavigation();
  const [text, setText] = useState('');
  const [asked, setAsked] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const recent = useLoad('recent', () => crm.recent());
  const found = useLoad(asked.replace(/[^\p{L}\p{N}]/gu, '').length >= 2 ? asked : null, () => crm.suggest(asked));
  const type = (next: string): void => {
    setText(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setAsked(next.trim()), 250);
  };
  const plural = (object: string): string => objectNamed(session, object)?.labelPlural ?? object;
  const items = asked && text.trim()
    ? (found.data?.results ?? []).map((r) => ({ object: r.object, item: { id: `${r.object}/${r.id}`, label: r.title, description: r.subtitle ?? plural(r.object), icon: iconOr(r.icon) } }))
    : null;
  const groups: readonly SearchGroup[] = items
    ? [...new Set(items.map((i) => i.object))].map((o) => ({ label: plural(o), items: items.filter((i) => i.object === o).map((i) => i.item) }))
    : [{ label: 'Recent Items', items: (recent.data ?? []).slice(0, 5).map((r) => { const o = objectNamed(session, r.object); return { id: `${r.object}/${r.id}`, label: r.display[o?.nameField ?? 'Name'] || '(no name)', description: o?.label, icon: iconOr(o?.icon ?? '') }; }) }];
  return (
    <GlobalSearch value={text} onChange={type} groups={groups} loading={found.loading} onOpen={recent.reload} onSubmit={(q) => go(links.search(q))}
      onPick={(item) => { const [object = '', id = ''] = item.id.split('/'); type(''); go(links.record(object, id)); }} />
  );
}

const DENSITIES: readonly (readonly [Density, string])[] = [['comfy', 'Comfy'], ['compact', 'Compact']];
function Person({ density, onDensity }: HeaderProps) {
  const { user } = useSession();
  const { links, go } = useNavigation();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={button} type="button" className="slds-button dl-avatar" aria-label="View profile" aria-expanded={open} onClick={() => setOpen(!open)}><Avatar name={user.name} size="small" /></button>
      {open && (
        <Popover open anchor={button as RefObject<HTMLElement | null>} align="end" label="View profile" className="dl-person-card" onClose={() => setOpen(false)} trapFocus>
          <div className="dl-person">
            <Avatar name={user.name} size="large" />
            <div><p className="dl-person-name">{user.name}</p>{user.email && <p>{user.email}</p>}<p><Button variant="base" onClick={() => { setOpen(false); go('/settings'); }}>Settings</Button><Button variant="base" onClick={() => { setOpen(false); go(links.recycleBin()); }}>Recycle Bin</Button></p></div>
          </div>
          <h3>Display Density</h3>
          <div role="radiogroup" aria-label="Display Density">
            {DENSITIES.map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={density === value} className="dl-density" onClick={() => onDensity(value)}><span>{density === value && <Icon name="utility:check" size="x-small" />}</span>{label}</button>)}
          </div>
        </Popover>
      )}
    </>
  );
}
