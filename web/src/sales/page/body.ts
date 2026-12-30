import type { PageBody } from '../../../../packages/platform/src/contracts.js';
import { allItems } from '../../../../packages/platform/src/page-engine/index.js';

/** Beside the Activities component the two lists of activities are left out. */
export const hasActivities = (body: PageBody): boolean => allItems(body).some((i) => i.component?.componentName === 'runtime_sales_activities:activityPanel');
