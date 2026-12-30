import type { ComponentType, ReactNode } from 'react';
import type { ResolvedPage } from '../../../../packages/platform/src/api.js';
import type { ComponentInstance, FieldInstance } from '../../../../packages/platform/src/contracts.js';
import type { ComponentDef, FieldSpot, PageItem, Part } from '../../../../packages/platform/src/page-engine/index.js';

/**
 * What the App Builder draws its canvas with. A change to `PageRendererProps` or `PageEditHooks` is written down
 * in the README, "A page inside the App Builder".
 */
export interface PageRendererProps {
  /** For the canvas: the page being edited, with the layouts of the record chosen for the preview. `record: null` draws made-up values. */
  readonly resolved: ResolvedPage;
  /** `edit`: nothing on the page acts, components whose visibility rule fails show too, and `hooks` are called. */
  readonly mode: 'run' | 'edit';
  readonly hooks?: PageEditHooks;
  /** Asks for the page again: after a save that may change its parts, or by an action. Only while running. */
  readonly onReload?: () => void;
}

/** A place on the page: a region of the template, or a facet (one tab, one accordion section, one field column), and the number in it. */
export interface PagePlace {
  readonly region: string;
  readonly index: number;
}

export interface EditedComponent {
  readonly component: ComponentInstance;
  /** Null for a component that is not in the catalogue. */
  readonly def: ComponentDef | null;
  readonly place: PagePlace;
}
export interface EditedField {
  readonly field: FieldInstance;
  readonly spot: FieldSpot;
  readonly label: string;
  readonly place: PagePlace;
}
export interface EditedRegion {
  /** The region's or facet's name in the page's body. */
  readonly name: string;
  /** "Right Sidebar", "Details" (the tab's name), "Column 1". */
  readonly label: string;
  /** `region`: of the template. `part`: inside a tab or an accordion section. `fields`: a column of a field section or the highlights' fields. */
  readonly kind: 'region' | 'part' | 'fields';
  /** The component it belongs to; null for a region of the template. */
  readonly owner: ComponentInstance | null;
  readonly items: readonly PageItem[];
}

/**
 * Called while the page is drawn in edit mode. Each gets what was drawn and gives back what to show instead, usually the
 * same thing inside a frame. They are plain functions, not components: give back an element of your own component to use
 * React hooks (`useDraggable`, `useDroppable`) in it. A hook that is left out changes nothing.
 */
export interface PageEditHooks {
  /** Around one component, also around a whole tabset, accordion or field section. */
  readonly component?: (item: EditedComponent, drawn: ReactNode) => ReactNode;
  /** Around one field of a Field Section or of the Dynamic Highlights Panel. */
  readonly field?: (item: EditedField, drawn: ReactNode) => ReactNode;
  /**
   * The content of a region, tab, accordion section or field column. `drawn` has one entry per item, in order and with its
   * key, so a drop line can go between two of them. It is empty for an empty region: show the place to drop into.
   */
  readonly region?: (region: EditedRegion, drawn: readonly ReactNode[]) => ReactNode;
  /** The tab or accordion section that is open, by the identifier of its tabset or accordion. Left out, the page keeps that itself. */
  readonly openPart?: (owner: ComponentInstance) => string | null | undefined;
  /** Someone opened a tab or an accordion section on the canvas. */
  readonly onOpenPart?: (owner: ComponentInstance, part: Part) => void;
  /** An automation's label by its API name, for the card that stands in for it. */
  readonly flowLabel?: (name: string) => string | undefined;
}

export interface ComponentProps {
  readonly component: ComponentInstance;
  readonly place: PagePlace;
}

export interface DrawnComponent {
  readonly name: string;
  readonly draw: ComponentType<ComponentProps>;
  /** Holds other components or fields, so in edit mode it stays alive while everything else is kept still. */
  readonly holds?: boolean;
}
export type ComponentRegistry = ReadonlyMap<string, DrawnComponent>;
