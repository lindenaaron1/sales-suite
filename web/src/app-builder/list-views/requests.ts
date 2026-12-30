import type { BuilderApi } from '../api/client';
import type { Design, DesignSaved, JsonObject } from '../engine';

export interface NewList {
  /** `Lead.Big_offices` */
  readonly name: string;
  readonly label: string;
}

export const createList = async (api: BuilderApi, { name, label }: NewList, body: JsonObject): Promise<Design> =>
  (await api.call<DesignSaved>('POST', '/builder/designs', { kind: 'listView', name, label, body, baseVersion: null, summary: '', shared: true })).design;
