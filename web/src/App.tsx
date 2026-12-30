import { Component, lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Alone } from './shell/Alone';
import { useStripApps } from './shell/own-apps';
import { BUILDER_HOME, ownAppHref, SALES_HOME } from './shell/Rail';
import { loadMe, useTeam } from './team/store';
import { Button, Illustration, SfArea, Spinner } from './ui';

const SalesArea = lazy(() => import('./sales/SalesArea'));
const OwnAppArea = lazy(async () => ({ default: (await import('./sales/SalesArea')).OwnAppArea }));
const AppBuilder = lazy(() => import('./app-builder/AppBuilder'));
const Settings = lazy(() => import('./settings/Settings'));

/** The first app of the strip. In a team that is not the same for everybody. */
function Start() {
  const { state, me, notLoaded } = useTeam();
  const { builder, sales, own } = useStripApps();
  if (state === null || state.mode === 'solo') return <Navigate replace to={SALES_HOME} />;
  if (!me && notLoaded) return <SfArea><Illustration picture="none" title="Sales Suite could not be opened." action={<Button onClick={() => void loadMe()}>Try Again</Button>}>It looks again by itself every few seconds.</Illustration></SfArea>;
  if (!me) return <SfArea><Spinner /></SfArea>;
  const first = sales ? SALES_HOME : own[0] ? ownAppHref(own[0].name) : builder ? BUILDER_HOME : null;
  return first ? <Navigate replace to={first} /> : <Alone><Illustration picture="none" title="There is no app here for you yet.">Ask an admin of your team to switch one on for you.</Illustration></Alone>;
}

/** An app that isn't switched on for this person says so. The server gives them nothing of it either. */
function Switched({ app, children }: { readonly app: 'sales' | 'builder'; readonly children: ReactNode }) {
  const { state, me } = useTeam();
  if (!me || state?.mode === 'solo' || me.can[app]) return children;
  return <Alone><Illustration picture="none" title={app === 'sales' ? "Sales isn't switched on for you." : "The App Builder isn't switched on for you."}>Ask an admin of your team if you need it.</Illustration></Alone>;
}

/** Something went wrong while drawing, or a part of the program could not be loaded: say so instead of an empty page. */
class Safe extends Component<{ readonly children: ReactNode }, { readonly failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { readonly failed: boolean } { return { failed: true }; }
  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return <SfArea><Illustration picture="none" title="This page could not be shown." action={<Button onClick={() => window.location.reload()}>Load Again</Button>}>Your records are safe. Load the page again. If that does not help, open another page and come back.</Illustration></SfArea>;
  }
}

export function App() {
  return (
    <Safe>
      <Suspense fallback={<SfArea><Spinner /></SfArea>}>
        <Routes>
          <Route path="/" element={<Start />} />
          <Route path="/sales/*" element={<Switched app="sales"><SalesArea /></Switched>} />
          <Route path="/apps/:name/*" element={<OwnAppArea />} />
          <Route path="/builder/*" element={<Switched app="builder"><AppBuilder /></Switched>} />
          <Route path="/settings/*" element={<Settings />} />
          <Route path="*" element={<Alone><Illustration picture="none" title="There is nothing at this address.">Choose an app at the left.</Illustration></Alone>} />
        </Routes>
      </Suspense>
    </Safe>
  );
}
