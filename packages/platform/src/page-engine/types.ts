import type { PageBody } from '../contracts.js';

export type PageType = PageBody['type'];
export type FormFactor = 'Large' | 'Medium' | 'Small';

/** What the property pane draws for a property, and what its value means. */
export type PropertyKind =
  | 'text' | 'longText' | 'richText' | 'number' | 'checkbox' | 'select' | 'multiSelect'
  /** Some of the choices, in the order they show. */
  | 'choiceList'
  /** One object, several objects. */
  | 'object' | 'objects'
  /** A list view of the object in `dependsOn`. */
  | 'listView'
  | 'report' | 'dashboard'
  /** An active screen automation, and one input per variable of the one chosen (`name=value`, or `name={!Record.Id}`). */
  | 'flow' | 'flowInputs'
  /** This record, or a lookup of it: the value is `Record.Id` or `Record.Account`. */
  | 'parentRecord'
  /** A lookup of this record's object. */
  | 'lookupField'
  /** A field of the page's object. */
  | 'field'
  /** Fields in the order they show, of `object` or else of the page's object. */
  | 'fieldList'
  /** A child list of the object in `dependsOn`; fields and one field of that child object. */
  | 'relatedList' | 'relatedFields' | 'relatedField' | 'relatedFilters'
  /** A list of actions, each with its own visibility rule. */
  | 'actions'
  /** One quick action that updates, or creates, the record in `dependsOn`. */
  | 'updateAction' | 'createAction'
  /** Any action of the page's object. */
  | 'action'
  /** Tabs or accordion sections: a facet of parts. */
  | 'parts'
  /** One of the parts of the property in `dependsOn`. */
  | 'part'
  /** A facet that holds fields. */
  | 'fields'
  /** Pages, tabs and addresses for the Launchpad. */
  | 'launchItems'
  /** A label from the list, or one's own words. */
  | 'label'
  /** Kept in the design, never offered: the program writes it by itself. */
  | 'hidden';

export interface PropertyDef {
  readonly name: string;
  readonly label: string;
  readonly kind: PropertyKind;
  /** What a component without this property has; one just dropped on a page too. Lists are given as arrays. */
  readonly default?: string | readonly string[] | null;
  /** What a component just dropped on a page has, where that is not `default`. */
  readonly start?: string;
  readonly required?: boolean;
  readonly help?: string;
  readonly choices?: readonly { readonly value: string; readonly label: string }[];
  readonly min?: number;
  readonly max?: number;
  /** The property this one's choices come from. */
  readonly dependsOn?: string;
  /** For a `fieldList`: the object, when it is not the page's. */
  readonly object?: string;
  /** Shown only while another property has this value. */
  readonly shownWhen?: { readonly name: string; readonly value: string };
  readonly group?: string;
}

export type ComponentGroup = 'Standard' | 'Custom' | 'Fields';

export interface ComponentDef {
  /** The API name kept in the page: `force:highlightsPanel`, `c:oppNotes`. */
  readonly name: string;
  readonly label: string;
  readonly group: ComponentGroup;
  readonly icon: string;
  readonly description: string;
  readonly pages: readonly PageType[];
  /** The objects whose record pages it fits; absent means every object. */
  readonly objects?: readonly string[];
  readonly properties: readonly PropertyDef[];
  /** Words at the top of the property pane. */
  readonly notice?: string;
  /** Second text of the property pane: where the content comes from, and what to open to change it. */
  readonly contentFrom?: { readonly text: string; readonly links: readonly ContentLink[] };
  readonly maxPerPage?: number;
  /** False for parts that only live inside another component, such as one tab. */
  readonly inPalette: boolean;
  /** Does something when clicked, so the Builder's canvas keeps it still. */
  readonly acts?: boolean;
  /** Reads from the server on its own when the page opens. */
  readonly loadsData?: boolean;
  /** Rough time to appear, in milliseconds, for Analyze. */
  readonly cost: number;
}

export type ContentLink = 'compactLayout' | 'pageLayout' | 'layoutFields' | 'layoutLists' | 'path' | 'listView' | 'quickAction';

export interface TemplateRegion {
  readonly name: string;
  readonly label: string;
  /** Twelfths of the page's width. */
  readonly columns: number;
  /** Regions with the same row stand side by side. */
  readonly row: number;
  /** `group`: the components stand on one shared card. */
  readonly look?: 'group';
}

export interface TemplateDef {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly pages: readonly PageType[];
  readonly formFactors: 'Desktop and phone' | 'Desktop';
  readonly regions: readonly TemplateRegion[];
  /** Pinned templates are offered for a new page but not in Change Template. */
  readonly pinned?: boolean;
}
