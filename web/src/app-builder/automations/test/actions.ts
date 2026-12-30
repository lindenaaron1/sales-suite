import { flowActions } from '../../../../../apps/sales/src/server/flows/actions';
import type { Core } from '../../../../../apps/sales/src/server/core/core';
import type { ActionInfo } from '../model/scope';

/** The actions of the program, without what runs them. */
export const ACTIONS: readonly ActionInfo[] = flowActions(() => ({}) as Core).map(({ run: _, ...action }) => action);
