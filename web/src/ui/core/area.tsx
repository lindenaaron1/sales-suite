import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from './cx';

export type Density = 'comfy' | 'compact';

export interface AreaSettings {
  /** Comfy: labels above values. Compact: labels beside values, tighter rows. */
  readonly density: Density;
  /** The person's time zone; dates with a time are shown and typed in it. */
  readonly timeZone: string;
  readonly currency: string;
  /** Where windows, menus and tooltips are drawn. */
  readonly layer: HTMLElement | null;
}

const DEFAULTS: AreaSettings = { density: 'comfy', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, currency: 'USD', layer: null };
const Settings = createContext<AreaSettings>(DEFAULTS);
export const useArea = (): AreaSettings => useContext(Settings);

export interface SfAreaProps {
  readonly density?: Density;
  readonly timeZone?: string;
  readonly currency?: string;
  /** "builder": the App Builder's own blue. */
  readonly look?: 'app' | 'builder';
  readonly className?: string;
  readonly children: ReactNode;
}

/** The outermost element of every page. Every component of this library must be inside one. */
export function SfArea({ density = DEFAULTS.density, timeZone = DEFAULTS.timeZone, currency = DEFAULTS.currency, look = 'app', className, children }: SfAreaProps) {
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  const settings = useMemo(() => ({ density, timeZone, currency, layer }), [density, timeZone, currency, layer]);
  const marks = cx(look === 'builder' && 'sf-builder-look', density === 'compact' && 'sf-density-compact');
  return (
    <Settings.Provider value={settings}>
      <div className={cx('sf-area', marks, className)}>{children}</div>
      <div className={cx('sf-area sf-portal', marks)} ref={setLayer} />
    </Settings.Provider>
  );
}

/** Draws its children in the layer above the page, with the same styles. */
export function Portal({ children }: { readonly children: ReactNode }) {
  const { layer } = useArea();
  return layer ? createPortal(children, layer) : null;
}
