import { useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { ownAppHref, Rail } from '../shell/Rail';
import { httpTransport } from './api/http';
import { SalesApp } from './SalesApp';

/** What opens at `/sales`. */
export default function SalesArea({ base = '/sales', app }: { readonly base?: string; readonly app?: string }) {
  const transport = useMemo(() => httpTransport(), []);
  const rail = useMemo(() => <Rail current={base} />, [base]);
  return <SalesApp transport={transport} base={base} app={app} rail={rail} />;
}

/** What opens at `/apps/<name>`: an app made in the App Builder, under its own name. */
export function OwnAppArea() {
  const { name = '' } = useParams();
  return <SalesArea key={name} base={ownAppHref(name)} app={name} />;
}
