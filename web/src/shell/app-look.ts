import { isIconName, type IconName } from '../ui';

export const HEX = /^#[0-9a-f]{6}$/i;
const SMALL_WORD = /^(and|or|of|the|for|a|an|to|in|on)$/i;

/** "Equipment" -> "Eq", "Fleet and Tools" -> "FT". */
export function lettersOf(label: string): string {
  const words = label.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const big = words.filter((w) => !SMALL_WORD.test(w));
  const from = big.length > 0 ? big : words;
  const [first, second] = from;
  if (!first) return '?';
  if (!second) { const [a = '', b = ''] = [...first]; return a.toUpperCase() + b.toLowerCase(); }
  return [first, second].map((w) => [...w][0]!.toUpperCase()).join('');
}

function light(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => { const c = parseInt(hex.slice(at, at + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** White or nearly black on this color, whichever can be read better. */
export const textOn = (hex: string): string => (1.05 / (light(hex) + 0.05) >= (light(hex) + 0.05) / 0.05 ? '#ffffff' : '#181818');

/** The icon chosen for an app, when there is one with this name. */
export const appIcon = (icon: string | null | undefined): IconName | null => (icon && isIconName(icon) ? icon : null);
