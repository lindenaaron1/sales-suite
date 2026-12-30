import type { DrawnComponent } from '../page/types';
import { ActionButton } from './action-button';
import { OPPORTUNITY_COMPONENTS } from './opportunity';

/** Components that work on the records of Sales. */
export const SALES_COMPONENTS: readonly DrawnComponent[] = [{ name: 'c:actionButton', draw: ActionButton }, ...OPPORTUNITY_COMPONENTS];
