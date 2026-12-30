import type { ReactNode } from 'react';
import { LeaveProvider } from '../lib/unsaved';
import { useTeam } from '../team/store';
import { SfArea, ToastProvider } from '../ui';
import { Rail } from './Rail';
import { Shell, ShellContext } from './Shell';

/** A page without an app around it. */
export function Alone({ children }: { readonly children: ReactNode }) {
  const { me } = useTeam();
  return <SfArea><ToastProvider><LeaveProvider><ShellContext value={{ rail: <Rail current={null} />, user: me?.user ?? null }}><Shell>{children}</Shell></ShellContext></LeaveProvider></ToastProvider></SfArea>;
}
