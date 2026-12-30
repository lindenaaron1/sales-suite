import { STANDARD_COMPONENTS } from '../components';
import { SALES_COMPONENTS } from '../sales';
import type { ComponentRegistry } from './types';

/** Every component a page can hold, by its API name. */
export const REGISTRY: ComponentRegistry = new Map([...STANDARD_COMPONENTS, ...SALES_COMPONENTS].map((c) => [c.name, c]));
