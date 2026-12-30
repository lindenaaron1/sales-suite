import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type LazyExoticComponent, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { createCrm, messageOf, type Transport } from '../sales/api/client';
import { CrmProvider } from '../sales/api/context';
import { useDesignChanges, useServerBack } from '../lib/design-changes';
import { useCurrency } from '../lib/money';
import { tellOwnApps } from '../lib/own-apps-changed';
import { tellZone } from '../lib/time-zone';
import { teamMode } from '../team/store';
import { Button, Illustration, SfArea, Spinner, ToastProvider } from '../ui';
import { createBuilderApi } from './api/client';
import { askingAgain } from './api/repeatable';
import type { SessionView } from './engine';
import { BuilderProvider } from './frame/context';
import { Frame, type SectionProps } from './frame/Frame';
import { LeaveProvider } from './frame/leave';
import { placeAt, type SectionId } from './frame/routes';
import { Shell, ShellContext, type ShellView } from './frame/Shell';
import { Home } from './home/Home';
import './styles/builder.css';

const SECTIONS: Readonly<Record<SectionId, LazyExoticComponent<ComponentType<SectionProps>>>> = {
  pages: lazy(() => import('./pages')),
  objects: lazy(() => import('./objects')),
  'list-views': lazy(() => import('./list-views')),
  automations: lazy(() => import('./automations')),
  texts: lazy(() => import('./texts')),
  reports: lazy(() => import('./reports')),
  apps: lazy(() => import('./apps')),
  data: lazy(() => import('./data')),
  history: lazy(() => import('./history')),
  bin: lazy(() => import('./history/Bin')),
};

export interface BuilderAppProps {
  readonly transport: Transport;
  /** The dark strip at the far left with the other apps. */
  readonly rail?: ReactNode;
}

/** The whole App Builder. It needs a router above it. */
export function BuilderApp({ transport, rail = null }: BuilderAppProps) {
  const [session, setSession] = useState<SessionView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const currency = useCurrency(session);
  const known = useRef(0);
  const reload = useRef<() => Promise<void>>(() => Promise.resolve());

  const { crm, api } = useMemo(() => {
    // Someone saved a design: the tables, tabs and labels this screen knows may be old.
    const onGeneration = (generation: number): void => {
      if (known.current === 0 || generation <= known.current) return;
      known.current = generation;
      tellOwnApps();
      void reload.current();
    };
    const send = askingAgain(transport);
    return { crm: createCrm(send, onGeneration), api: createBuilderApi(send, onGeneration) };
  }, [transport]);

  const load = useCallback(async () => {
    try {
      const view = await api.call<SessionView>('GET', teamMode() === 'solo' ? '/session?app=Sales' : '/session');
      known.current = Math.max(known.current, view.generation);
      setSession(view);
      setError(null);
      if (await tellZone(transport, view.user.timeZone)) void reload.current();
    } catch (e) {
      setError(messageOf(e));
    }
  }, [api, transport]);
  reload.current = load;
  useEffect(() => { void load(); }, [load]);
  useDesignChanges(() => void load());
  useServerBack(() => { if (error) void load(); });

  const user = session?.user ?? null;
  const shell = useMemo<ShellView>(() => ({ rail, user }), [rail, user]);
  let content: ReactNode;
  if (!session) {
    content = (
      <Shell>
        {error
          ? <Illustration picture="none" title="The App Builder could not be opened." action={<Button onClick={() => void load()}>Try again</Button>}>{error}</Illustration>
          : <div className="lb-alone"><Spinner label="Opening the App Builder" /></div>}
      </Shell>
    );
  } else {
    content = <CrmProvider crm={crm} session={session} onReloadSession={load}><BuilderProvider api={api} crm={crm}><Place /></BuilderProvider></CrmProvider>;
  }
  return (
    <SfArea look="builder" timeZone={user?.timeZone} currency={currency}>
      <ToastProvider><LeaveProvider><ShellContext value={shell}>{content}</ShellContext></LeaveProvider></ToastProvider>
    </SfArea>
  );
}

function Place() {
  const { pathname } = useLocation();
  const place = placeAt(pathname);
  if (!place) return <Frame section={null}><Illustration picture="none" title="There is nothing at this address.">Choose a part of the App Builder at the left.</Illustration></Frame>;
  if (!place.section) return <Frame section={null}><Home /></Frame>;
  const Section = SECTIONS[place.section];
  return <Suspense fallback={<div className="lb-alone"><Spinner /></div>}><Section key={place.section} rest={place.rest} /></Suspense>;
}
