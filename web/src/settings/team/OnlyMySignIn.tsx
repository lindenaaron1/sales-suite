import { useEffect, useMemo } from 'react';
import { httpTransport } from '../../sales/api/http';
import { LeaveProvider, useGo } from '../../lib/unsaved';
import { Logo } from '../../shell/Rail';
import { createTeamApi } from '../../team/api';
import { holdPage } from '../../team/store';
import '../../team/team.css';
import { Button, SfArea, ToastProvider } from '../../ui';
import { MySignIn } from './MySignIn';
import '../settings.css';

/** "My sign-in" without the settings around it, for somebody who can't open any app yet. */
export default function OnlyMySignIn({ name }: { readonly name: string }) {
  useEffect(() => { document.title = 'My sign-in | Sales Suite'; }, []);
  // New recovery codes may stand here: nothing takes the page away before the person goes back.
  useEffect(() => { holdPage(true); return () => holdPage(false); }, []);
  return <SfArea look="builder"><ToastProvider><LeaveProvider><Page name={name} /></LeaveProvider></ToastProvider></SfArea>;
}

function Page({ name }: { readonly name: string }) {
  const go = useGo();
  const team = useMemo(() => createTeamApi(httpTransport()), []);
  return (
    <main className="tm-own" id="sf-main">
      <div className="tm-row tm-row_apart"><Logo /><Button onClick={() => go('/')}>Back</Button></div>
      <h1 className="lb-title">My sign-in</h1>
      <MySignIn team={team} session={{ user: { name, email: '' } }} />
    </main>
  );
}
