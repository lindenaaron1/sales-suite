import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useDesignChanges, type ChangesView } from '../../lib/design-changes';
import { Button, InlineAlert, useToast } from '../../ui';
import type { DesignRef } from '../engine';
import { useApi } from './context';

export const isAmong = ({ designs }: ChangesView, ref: DesignRef | null): boolean => ref !== null && designs.some((d) => d.kind === ref.kind && d.name.toLowerCase() === ref.name.toLowerCase());

/** A save of this very page is told as well, a moment before the page knows its new version. */
export const OWN_SAVE_MS = 800;

/**
 * For an editor: the design it holds was saved somewhere else, in another window or by an AI. Without changes of one's own
 * the new version opens by itself. With changes they stay, and the words it gives back offer the new version.
 */
export function useChangedElsewhere(design: { readonly kind: DesignRef['kind']; readonly name: string; readonly version: number } | null, dirty: boolean, onReload: () => void): ReactNode {
  const api = useApi();
  const toast = useToast();
  const [newer, setNewer] = useState<number | null>(null);
  const now = useRef({ design, dirty, onReload });
  now.current = { design, dirty, onReload };
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const look = async (): Promise<void> => {
    const held = now.current.design;
    if (!held) return;
    const found = await api.design({ kind: held.kind, name: held.name }).catch(() => null);
    const { design: open, dirty: changed, onReload: reload } = now.current;
    if (!found || !open || open.name !== held.name || found.version <= open.version) return;
    if (changed) { setNewer(found.version); return; }
    reload();
    toast({ variant: 'info', title: `"${found.label}" was changed somewhere else. You see the new version.` });
  };
  useDesignChanges((changes) => {
    if (!isAmong(changes, now.current.design)) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void look(), OWN_SAVE_MS);
  });
  if (newer === null || !design || design.version >= newer) return null;
  return (
    <InlineAlert variant="warning">
      This was changed somewhere else in the meantime. Your own changes are still here. Save asks you which one to keep.{' '}
      <Button variant="base" onClick={() => { setNewer(null); onReload(); }}>Open the new version and lose mine</Button>
    </InlineAlert>
  );
}
