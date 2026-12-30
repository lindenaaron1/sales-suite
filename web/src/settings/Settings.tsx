import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import type { SessionView } from '../../../packages/platform/src/api.js';
import type { TeamMode } from '../../../packages/platform/src/team-api.js';
import { messageOf } from '../sales/api/client';
import { httpTransport } from '../sales/api/http';
import { useServerBack } from '../lib/design-changes';
import { useCurrency } from '../lib/money';
import { allowedOf, type Allowed } from '../lib/rights';
import { LeaveProvider, useGo } from '../lib/unsaved';
import { Rail } from '../shell/Rail';
import { PlainLink, Shell, ShellContext } from '../shell/Shell';
import { createTeamApi, type TeamApi } from '../team/api';
import { useTeamMode } from '../team/store';
import '../team/team.css';
import { Button, Illustration, SfArea, Spinner, ToastProvider, VerticalNavigation, type IconName } from '../ui';
import { AiPage } from './AiPage';
import { createSettings, type SettingsApi } from './api';
import { General } from './General';
import { NotSent } from './NotSent';
import { Log } from './team/Log';
import { MySignIn } from './team/MySignIn';
import { Office, TeamStart } from './team/Office';
import { People } from './team/People';
import { Roles } from './team/Roles';
import { Sharing } from './team/Sharing';
import { Turns } from './team/Turns';
import './settings.css';

const HOME = '/settings';
interface Page { readonly id: string; readonly label: string; readonly icon: IconName; readonly body: (props: SettingsPageProps) => ReactNode }
const GENERAL: Page = { id: 'general', label: 'General', icon: 'utility:settings', body: (props) => <General {...props} /> };
const MY_SIGN_IN: Page = { id: 'sign-in', label: 'My sign-in', icon: 'utility:lock', body: (props) => <MySignIn {...props} /> };
const REST: readonly Page[] = [
  { id: 'ai', label: 'AI connection', icon: 'utility:magicwand', body: (props) => <AiPage {...props} /> },
  { id: 'not-sent', label: 'Written E-Mails', icon: 'utility:email', body: (props) => <NotSent {...props} /> },
];
const START: Page = { id: 'team', label: 'Team', icon: 'utility:groups', body: (props) => <TeamStart {...props} /> };
const TEAM: readonly Page[] = [
  { id: 'people', label: 'People', icon: 'utility:people', body: (props) => <People {...props} /> },
  { id: 'roles', label: 'Roles', icon: 'utility:user_role', body: (props) => <Roles {...props} /> },
  { id: 'sharing', label: 'Sharing', icon: 'utility:share', body: (props) => <Sharing {...props} /> },
  { id: 'turns', label: 'Giving out leads', icon: 'utility:rotate', body: (props) => <Turns {...props} /> },
  { id: 'log', label: 'Activity log', icon: 'utility:clock', body: (props) => <Log {...props} /> },
];
const HOLDER: Page = { id: 'team', label: 'Office', icon: 'utility:desktop', body: (props) => <Office {...props} /> };
const pathOf = (id: string): string => (id === 'general' ? HOME : `${HOME}/${id}`);

/** The pages of the settings, by who looks. */
function pagesFor(mode: TeamMode, admin: boolean): readonly { readonly id: string; readonly label?: string; readonly pages: readonly Page[] }[] {
  if (mode === 'solo') return [{ id: 'settings', pages: [GENERAL, ...REST, START] }];
  return [
    { id: 'settings', pages: [GENERAL, MY_SIGN_IN, ...REST] },
    ...(admin ? [{ id: 'team', label: 'Team', pages: [...TEAM, mode === 'server' ? { ...HOLDER, label: 'Server' } : HOLDER] }] : []),
  ];
}

export interface SettingsPageProps {
  readonly api: SettingsApi;
  readonly team: TeamApi;
  readonly session: SessionView;
  readonly allowed: Allowed;
  readonly onChanged: () => Promise<void>;
}

/** What opens at `/settings`. */
export default function Settings() {
  const { api, team } = useMemo(() => { const send = httpTransport(); return { api: createSettings(send), team: createTeamApi(send) }; }, []);
  const mode = useTeamMode();
  const [session, setSession] = useState<SessionView | null>(null);
  const allowed = useMemo(() => (session ? allowedOf(session, mode) : null), [session, mode]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setSession(await api.session());
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    }
  }, [api]);
  useEffect(() => { void load(); }, [load]);
  useServerBack(() => { if (error) void load(); });
  const currency = useCurrency(session);
  const user = session?.user ?? null;
  const shell = useMemo(() => ({ rail: <Rail current={null} />, user }), [user]);
  return (
    <SfArea look="builder" timeZone={session?.user.timeZone} currency={currency}>
      <ToastProvider>
        <LeaveProvider>
          <ShellContext value={shell}>
            <Pages mode={mode} waiting={error
              ? <Illustration picture="none" title="The settings could not be opened." action={<Button onClick={() => void load()}>Try again</Button>}>{error}</Illustration>
              : session ? null : <div className="st-wait"><Spinner label="Opening the settings" /></div>}
            >{session && allowed ? { api, team, session, allowed, onChanged: load } : null}</Pages>
          </ShellContext>
        </LeaveProvider>
      </ToastProvider>
    </SfArea>
  );
}

function Pages({ mode, waiting, children }: { readonly mode: TeamMode; readonly waiting: ReactNode; readonly children: SettingsPageProps | null }) {
  const go = useGo();
  const { pathname } = useLocation();
  const at = pathname.replace(/\/+$/, '').slice(HOME.length + 1) || 'general';
  const sections = pagesFor(mode, children?.allowed.admin ?? false);
  const page = sections.flatMap((s) => s.pages).find((p) => p.id === at);
  const title = page?.label ?? 'Settings';
  useEffect(() => { document.title = `${title === 'General' ? 'Settings' : title} | Sales Suite`; }, [title]);
  const side = (
    <>
      <PlainLink className="st-side-title" to={HOME}>Settings</PlainLink>
      <VerticalNavigation label="Settings" current={page?.id ?? null} onSelect={(id) => go(pathOf(id))} sections={sections.map((s) => ({ id: s.id, label: s.label, items: s.pages.map(({ id, label, icon }) => ({ id, label, icon, href: pathOf(id) })) }))} />
    </>
  );
  const body = (props: SettingsPageProps): ReactNode => (page ? page.body(props) : <Illustration picture="none" title="There is nothing at this address." action={<Button onClick={() => go(HOME)}>All Settings</Button>} />);
  return <Shell side={side}><div className="st-page" key={at}><h1 className="lb-title">{title}</h1>{waiting ?? (children && body(children))}</div></Shell>;
}
