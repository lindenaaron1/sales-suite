import { DESIGN_KINDS } from '../../../../packages/platform/src/contracts.js';
import { APPS } from './apps.js';
import { DATA } from './data.js';
import { FLOWS } from './flow.js';
import { PAGES } from './pages.js';
import { REPORTS } from './reports.js';
import type { Format } from './schema.js';

export { FIELD_TYPES } from './data.js';
export { TABS } from './apps.js';
export type { Example, Format } from './schema.js';

export const KINDS = DESIGN_KINDS;
export type Kind = (typeof KINDS)[number];

/** Every kind of design a person can change, with its format and two examples that work as they are. */
export const FORMATS: { readonly [K in Kind]: Format } = { ...DATA, ...PAGES, ...FLOWS, ...REPORTS, ...APPS };
