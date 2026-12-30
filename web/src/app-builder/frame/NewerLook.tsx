import type { ReactNode } from 'react';
import { SfArea, useArea } from '../../ui';

/** Automations, reports, dashboards and list views have the rounder look; the other parts of the App Builder the plainer one. */
export function NewerLook({ children }: { readonly children: ReactNode }) {
  const { timeZone } = useArea();
  return <SfArea timeZone={timeZone} className="lb-newer">{children}</SfArea>;
}
