import { buttonText, type FieldDef } from '../../engine';
import { pathTo } from '../../frame/routes';
import type { ActionChoice } from '../../pages/editor/preview';
import { fieldOptions, Go } from '../shared';
import { typeWords } from '../fields/types';
import { fieldsIn, type LayoutDraft } from './model';
import type { RelatedChoice } from './related';
import type { Category, Tile } from './Trough';

/** The highlights panel calls its Email button EmailHighlightAction; this one opens the e-mail box. */
const EMAIL: ActionChoice = { name: 'SendEmail', label: '', group: 'Global Quick Actions', icon: null, type: 'standard', target: 'SendEmail', body: null };
export const withEmail = (choices: readonly ActionChoice[], labels: Readonly<Record<string, string>>): readonly ActionChoice[] =>
  (choices.some((c) => c.name === EMAIL.name) ? choices : [...choices, { ...EMAIL, label: buttonText(labels, EMAIL.name)! }]);

const TYPES: Readonly<Record<string, LayoutDraft['actions'][number]['type']>> = { 'Standard Actions': 'StandardButton', 'Custom Buttons': 'CustomButton', 'Productivity Actions': 'ProductivityAction' };
export const actionType = (choice: ActionChoice | undefined): LayoutDraft['actions'][number]['type'] => TYPES[choice?.group ?? ''] ?? 'QuickAction';

/** Every object has them, and the palette offers them nowhere. */
const NOT_ON_LAYOUTS: ReadonlySet<string> = new Set(['Id', 'IsDeleted', 'SystemModstamp']);

export function fieldTiles(fields: readonly FieldDef[], used: ReadonlySet<string>): readonly Tile[] {
  const byName = new Map(fields.map((f) => [f.name, f]));
  return fieldOptions(fields.filter((f) => !NOT_ON_LAYOUTS.has(f.name))).map(({ value, label }) => ({ id: value, label, data: { what: 'field', field: value }, used: used.has(value), tip: `${label} (${value}), ${typeWords(byName.get(value)!)}` }));
}
export const SPACE: Tile = { id: 'blank space', label: 'Blank Space', data: { what: 'space' }, special: true };
const SECTION: Tile = { id: 'section', label: 'Section', data: { what: 'section', id: null }, special: true };

export function categoriesOf(draft: LayoutDraft, fields: readonly FieldDef[], choices: readonly ActionChoice[], lists: readonly RelatedChoice[], object: string): readonly Category[] {
  const placed = new Set(draft.actions.map((a) => a.name));
  const actions = (some: readonly ActionChoice[]): readonly Tile[] => some.map((c) => ({ id: c.name, label: c.label, data: { what: 'action' as const, name: c.name }, used: placed.has(c.name), tip: c.name })).sort((a, b) => a.label.localeCompare(b.label));
  const buttons = choices.filter((c) => ['StandardButton', 'CustomButton'].includes(actionType(c)));
  const onPage = <>These are placed on the page of the object, where they can also have visibility rules. <Go to={pathTo('objects', object, 'record-pages')}>Open its Record Pages</Go></>;
  return [
    { id: 'fields', label: 'Fields', tiles: [SECTION, SPACE, ...fieldTiles(fields, fieldsIn(draft))] },
    { id: 'buttons', label: 'Buttons', tiles: actions(buttons) },
    { id: 'links', label: 'Custom Links', tiles: [], note: onPage },
    { id: 'quick', label: 'Quick Actions', tiles: actions(choices.filter((c) => !buttons.includes(c) && actionType(c) === 'QuickAction')) },
    { id: 'all-actions', label: 'All Actions', tiles: actions(choices) },
    { id: 'lists', label: 'Related Lists', tiles: lists.map((l) => ({ id: l.name, label: l.label, data: { what: 'list', name: l.name }, used: draft.lists.some((x) => x.relatedList === l.name), tip: l.name })) },
    { id: 'charts', label: 'Report Charts', tiles: [], note: onPage },
    { id: 'components', label: 'Components', tiles: [], note: onPage },
  ];
}
