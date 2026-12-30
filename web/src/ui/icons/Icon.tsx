import type { CSSProperties } from 'react';
import { cx } from '../core/cx';
import { ICON_COLORS, ICON_NAMES } from './names';
import actionUrl from '../vendor/icons/action.svg?url&no-inline';
import customUrl from '../vendor/icons/custom.svg?url&no-inline';
import doctypeUrl from '../vendor/icons/doctype.svg?url&no-inline';
import standardUrl from '../vendor/icons/standard.svg?url&no-inline';
import utilityUrl from '../vendor/icons/utility.svg?url&no-inline';

export type IconSet = keyof typeof ICON_NAMES;
export type IconName = { [S in IconSet]: `${S}:${(typeof ICON_NAMES)[S][number]}` }[IconSet];
export type UtilityIconName = (typeof ICON_NAMES)['utility'][number];
export type IconSize = 'xx-small' | 'x-small' | 'small' | 'medium' | 'large';

const URLS: Record<IconSet, string> = { utility: utilityUrl, standard: standardUrl, action: actionUrl, custom: customUrl, doctype: doctypeUrl };

/** Tile colours that differ from the icon set. */
const OWN_COLORS: { readonly [name: string]: string } = { 'standard:lead': '#06A59A', 'standard:opportunity': '#FF5D2D' };

const known = new Map<string, ReadonlySet<string>>(Object.entries(ICON_NAMES).map(([set, names]) => [set, new Set<string>(names)]));

export function isIconName(name: string): name is IconName {
  const [set = '', symbol = ''] = name.split(':');
  return known.get(set)?.has(symbol) ?? false;
}

/** The name if we ship that icon, otherwise a grey stand-in. For names that come out of designs. */
export function iconOr(name: string | null | undefined, fallback: IconName = 'standard:default'): IconName {
  return name && isIconName(name) ? name : fallback;
}

export function iconHref(name: IconName): string {
  const [set, symbol] = name.split(':') as [IconSet, string];
  return `${URLS[set]}#${symbol}`;
}

/** The tile colour of a standard, custom or action icon; undefined for the other two sets. */
export function iconColor(name: IconName): string | undefined {
  const [set, symbol] = name.split(':') as [IconSet, string];
  return OWN_COLORS[name] ?? ICON_COLORS[set]?.[symbol];
}

export interface IconProps {
  readonly name: IconName;
  readonly size?: IconSize;
  /** Read out by screen readers and shown on hover; leave out when the icon only decorates a text. */
  readonly title?: string;
  /** Utility icons only. */
  readonly variant?: 'default' | 'inverse' | 'error' | 'warning' | 'success' | 'brand' | 'light' | 'inherit';
  readonly className?: string;
  readonly style?: CSSProperties;
}

const VARIANT_CLASS = {
  default: 'slds-icon-text-default', error: 'slds-icon-text-error', warning: 'slds-icon-text-warning', success: 'slds-icon-text-success',
  light: 'slds-icon-text-light', brand: 'sf-icon_brand', inverse: '', inherit: 'sf-icon_inherit',
} as const;

/** One of the bundled icons. Standard, custom and action icons come on their coloured circle. */
export function Icon({ name, size, title, variant = 'default', className, style }: IconProps) {
  const set = name.slice(0, name.indexOf(':')) as IconSet;
  const color = iconColor(name);
  return (
    <span
      className={cx('slds-icon_container', set === 'utility' && 'slds-icon-utility', set === 'action' && 'slds-icon_container_circle', (set === 'standard' || set === 'custom') && 'sf-icon-circle', className)}
      style={color ? { backgroundColor: color, ...style } : style}
      title={title}
    >
      <svg className={cx('slds-icon', size && size !== 'medium' && `slds-icon_${size}`, set === 'utility' && VARIANT_CLASS[variant])} aria-hidden="true">
        <use href={iconHref(name)} />
      </svg>
      {title ? <span className="slds-assistive-text">{title}</span> : null}
    </span>
  );
}

/** Only the drawing, for use inside a button: it takes the button's colour. */
export function ButtonGlyph({ name, className }: { readonly name: IconName; readonly className?: string }) {
  return (
    <svg className={cx('slds-button__icon', className)} aria-hidden="true">
      <use href={iconHref(name)} />
    </svg>
  );
}

/** A gold star, 34 px unless a size is given. */
export function GoldStar({ size = 34, title = 'Marked' }: { readonly size?: number; readonly title?: string }) {
  return (
    <svg className="sf-gold-star" width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={title}>
      <title>{title}</title>
      <path d="M32 4.5 40.2 23l20.1 2.1-15 13.5 4.2 19.8L32 48.3 14.5 58.4l4.2-19.8-15-13.5L23.8 23z" fill="#D4AF37" stroke="#8A6D2F" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}
