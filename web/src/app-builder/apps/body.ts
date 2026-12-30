import type { JsonObject, PageRegion } from '../engine';
import type { IconName } from '../../ui';

/** The body of an `app` design: an app with its tabs, its look and its settings. */
export interface AppBody {
  readonly label: string;
  readonly description?: string | null;
  readonly formFactors: readonly string[];
  readonly navType: 'Standard' | 'Console';
  readonly uiType: string;
  readonly tabs: readonly string[];
  /** The "+" menu, by the names of `GLOBAL_ACTIONS`. Absent: all of them in their usual order. */
  readonly globalActions?: readonly string[];
  /** The name of a `page` design of type `UtilityBar`. */
  readonly utilityBar?: string | null;
  readonly brand?: { readonly headerColor?: string | null; readonly logo?: string | null; readonly shouldOverrideOrgTheme?: boolean } | null;
  readonly isNavPersonalizationDisabled?: boolean;
  readonly isNavAutoTempTabsDisabled?: boolean;
  /** In the strip at the left: a name of the icon set, such as `utility:company`. Without one the first letters of the name stand there. */
  readonly icon?: string | null;
  /** The color of its square in the strip, `#RRGGBB`. */
  readonly color?: string | null;
  /** Its home page is blank until one is made for it. An app without this shows the usual one. */
  readonly emptyHome?: boolean;
}

export const newApp = (label: string, description: string): AppBody =>
  ({ label, description: description || null, formFactors: ['Large'], navType: 'Standard', uiType: 'Lightning', tabs: ['standard-home'], utilityBar: null, isNavPersonalizationDisabled: false, isNavAutoTempTabsDisabled: false, emptyHome: true, icon: null, color: null });

export interface UtilityItem {
  readonly identifier: string;
  readonly component: string;
  readonly label: string;
  readonly icon: string;
  readonly width: number;
  readonly height: number;
  readonly startAutomatically: boolean;
  /** The item's own settings, by the names in its design: `entityName` and `filterName` of a list view, `entityNames` and `pageSize` of Recent Items. */
  readonly properties?: UtilityProperties;
}
export type UtilityProperties = Readonly<Record<string, string | readonly string[]>>;
export interface UtilityBar { readonly centered: boolean; readonly items: readonly UtilityItem[] }

/** What an app can show in its utility bar. */
export const UTILITY_ITEMS: readonly Omit<UtilityItem, 'identifier' | 'startAutomatically'>[] = [
  { component: 'flexipage:recentItems', label: 'Recent Items', icon: 'clock', width: 340, height: 480 },
  { component: 'notes:notesUtilityItem', label: 'Notes', icon: 'note', width: 480, height: 480 },
  { component: 'flexipage:filterListCard', label: 'List View', icon: 'rows', width: 640, height: 480 },
];
/** The icon of an item whose design names none, or one that is not there. */
export const usualIcon = (component: string): IconName => ICONS.get(component) ?? 'utility:apps';
const ICONS = new Map(UTILITY_ITEMS.map((i) => [i.component, `utility:${i.icon}` as IconName]));
/** An app can show several of these, each with its own objects or list; of the others one is enough. */
export const REPEATED_ITEMS: ReadonlySet<string> = new Set(['flexipage:recentItems', 'flexipage:filterListCard']);
const LIST_VIEW = 'flexipage:filterListCard';

/** What still has to be chosen before the item can be saved. */
export const missingSettings = ({ component, properties }: Pick<UtilityItem, 'component' | 'properties'>): readonly string[] =>
  (component === LIST_VIEW ? ['entityName', 'filterName'].filter((name) => !properties?.[name]?.length) : []);

/** The utility bar is a page of its own, of the type `UtilityBar`. */
export interface UtilityPage {
  readonly masterLabel: string;
  readonly type: 'UtilityBar';
  readonly template: { readonly name: string; readonly properties?: readonly { readonly name: string; readonly value: string }[] };
  readonly flexiPageRegions: readonly PageRegion[];
}

const OF_THE_BAR: ReadonlySet<string> = new Set(['label', 'icon', 'width', 'height', 'eager']);

export function readUtilityBar(body: unknown): UtilityBar {
  const { flexiPageRegions = [], template } = (body ?? {}) as Partial<UtilityPage>;
  const placed = flexiPageRegions.flatMap((r) => r.itemInstances.flatMap((i) => i.componentInstance ?? []));
  return {
    centered: template?.properties?.some((p) => p.name === 'isLeftAligned' && p.value === 'false') ?? false,
    items: placed.map((c) => {
      const text = (name: string): string | undefined => c.componentInstanceProperties.find((p) => p.name === name)?.value ?? undefined;
      const known = UTILITY_ITEMS.find((u) => u.component === c.componentName);
      const own = c.componentInstanceProperties.flatMap((p): [string, string | readonly string[]][] => {
        if (OF_THE_BAR.has(p.name)) return [];
        return p.valueList ? [[p.name, p.valueList.valueListItems.map((v) => v.value)]] : typeof p.value === 'string' ? [[p.name, p.value]] : [];
      });
      return {
        identifier: c.identifier, component: c.componentName, label: text('label') ?? known?.label ?? c.componentName, icon: text('icon') ?? known?.icon ?? 'apps',
        width: Number(text('width') ?? known?.width ?? 340), height: Number(text('height') ?? known?.height ?? 480), startAutomatically: text('eager') === 'true',
        ...(own.length > 0 && { properties: Object.fromEntries(own) }),
      };
    }),
  };
}

export function writeUtilityBar(label: string, { centered, items }: UtilityBar): JsonObject {
  const property = (name: string, value: string) => ({ name, type: 'decorator', value });
  const setting = ([name, value]: [string, string | readonly string[]]): JsonObject => (typeof value === 'string' ? { name, value } : { name, valueList: { valueListItems: value.map((v) => ({ value: v })) } });
  return {
    masterLabel: label, type: 'UtilityBar', template: { name: 'one:utilityBarTemplateDesktop', properties: [{ name: 'isLeftAligned', value: String(!centered) }] },
    flexiPageRegions: [{
      name: 'utilityItems', type: 'Region',
      itemInstances: items.map((i) => ({
        componentInstance: {
          componentName: i.component, identifier: i.identifier,
          componentInstanceProperties: [property('label', i.label), property('icon', i.icon), property('width', String(i.width)), property('height', String(i.height)), property('eager', String(i.startAutomatically)), ...Object.entries(i.properties ?? {}).filter(([, v]) => v.length > 0).map(setting)],
        },
      })),
    }],
  };
}
