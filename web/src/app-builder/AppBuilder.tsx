import { useMemo } from 'react';
import { httpTransport } from '../sales/api/http';
import { BUILDER_HOME, Rail } from '../shell/Rail';
import { BuilderApp } from './BuilderApp';

/** What opens at `/builder`. */
export default function AppBuilder() {
  const transport = useMemo(() => httpTransport(), []);
  const rail = useMemo(() => <Rail current={BUILDER_HOME} />, []);
  return <BuilderApp transport={transport} rail={rail} />;
}
