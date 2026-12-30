// Colours of report and dashboard charts.

const hex = (list: string): readonly string[] => list.split(' ').map((c) => `#${c}`);

// Most palettes have six colours of their own and go on with the first one's twenty.
const AURORA = '3296ED 77B9F2 9D53F2 C398F5 26ABA4 4ED4CD F7A452 FACA9B F2536D F598A7 96D44E C7F296 537BF2 7796F2 F253D2 F598E2 EDBE32 F5DE98 4ED469 7CEB92';
const WILDFLOWERS = '0176D3 16325C 76DED9 08A69E E2CE7D E69F00 C23934 CA8501 60B17D 00716B 94E3B1 009E73 93C9F8 3A93BA 0070D2 ABDCF4 8073F7 7B399C CC79A7 E2B1FA AF5CD8 C9CED8 98A1AE 656F7E 000000';
const then = (own: string): readonly string[] => hex(`${own} ${AURORA}`);

export const PALETTES = {
  aurora: hex(AURORA),
  brand: hex('066AFE 002775 57A3FD 0B5CAB AACBFF 0D9DDA 03234D 78B0FD'),
  nightfall: then('FACA9B CE86BC 9232E0 5D19D4 2A2396 053661'),
  wildflowers: hex(WILDFLOWERS),
  sunrise: then('F5DE98 F5C062 F59623 CE6716 762F3D 300561'),
  bluegrass: then('C7F296 94E7A8 51D2BB 27AAB0 116985 053661'),
  ocean: then('96F2A9 64CFC6 289EE3 1C6BD0 40308A 61054F'),
  heat: then('C7F296 D8E167 E3C52C D19214 934214 610514'),
  dusk: then('98C9F5 BAC6A4 E0BC3D D49B08 966002 613102'),
  pond: then('C398F5 8593F5 358AEF 0C7FC5 0A6E67 0A611B'),
  watermelon: then('F598A7 F56580 F4284E C11C2F 5C3F22 0A611B'),
  fire: then('F5DE98 F5C066 F59527 D56613 952F13 610514'),
  water: then('96F2EE 68CEEE 2D9CED 0E6ECE 073E92 051C61'),
  lake: then('98C9F5 72C9BD 44C972 38AB3D 4D6719 613102'),
  mineral: hex('964FF8 0D9DDA 077673 B04172 F67164 CA2A34 509F6A 6D4EFB FD6999 F8B639 06A59A 1B68CC C95339 BE8DFD'),
  reportDefault: hex(WILDFLOWERS),
  gray: hex('5C5C5C C9C9C9 2E2E2E 939393 E5E5E5 747474 AEAEAE 444444'),
  colorSafe: hex('FF800E 006BA4 ABABAB 595959 5F9CD1 C85200 A2C8EC 898989 FFBC40 CFCFCF 00707A FFB4C0'),
} as const satisfies Record<string, readonly string[]>;
export type PaletteName = keyof typeof PALETTES;

/** The dashboard's palettes in the order of its window, and the report chart's four. */
export const DASHBOARD_PALETTES: ReadonlyArray<{ readonly name: PaletteName; readonly label: string }> = [
  { name: 'aurora', label: 'Aurora' }, { name: 'brand', label: 'Brand' }, { name: 'nightfall', label: 'Nightfall' }, { name: 'wildflowers', label: 'Wildflowers' }, { name: 'sunrise', label: 'Sunrise' },
  { name: 'bluegrass', label: 'Bluegrass' }, { name: 'ocean', label: 'Ocean' }, { name: 'heat', label: 'Heat' }, { name: 'dusk', label: 'Dusk' }, { name: 'pond', label: 'Pond' }, { name: 'watermelon', label: 'Watermelon' },
  { name: 'fire', label: 'Fire' }, { name: 'water', label: 'Water' }, { name: 'lake', label: 'Lake' }, { name: 'mineral', label: 'Mineral (Accessible)' },
];
export const REPORT_PALETTES: ReadonlyArray<{ readonly name: PaletteName; readonly label: string }> = [
  { name: 'reportDefault', label: 'Default Palette' }, { name: 'brand', label: 'Brand' }, { name: 'gray', label: 'Gray Palette' }, { name: 'colorSafe', label: 'Color Safe Palette' },
];

export const colorAt = (palette: PaletteName, i: number): string => PALETTES[palette][i % PALETTES[palette].length]!;

/** Gauge and metric ranges: red, yellow, green. */
export const RANGE_COLORS = { low: '#EA001E', middle: '#FCC003', high: '#2E844A' } as const;
