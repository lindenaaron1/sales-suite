import type { BuilderApi, DesignUse } from '../../api/client';
import type { Design, JsonObject } from '../../engine';

/** What a change of a field would do to the values people entered. */
export interface ChangePreview {
  /** Why it can't be done at all. */
  readonly refused?: string | null;
  /** What would be lost. */
  readonly warning?: string | null;
  readonly lost?: number;
}
export interface DeleteCheck {
  readonly canDelete: boolean;
  readonly locked: boolean;
  readonly uses: readonly DesignUse[];
  /** Null for an encrypted field, whose values can't be counted. */
  readonly recordsWithValue: number | null;
}
export interface NewField {
  /** With the `__c`. */
  readonly name: string;
  readonly label: string;
  readonly body: JsonObject;
  /** `Lead.Lead Layout` */
  readonly addToLayouts: readonly string[];
  /** Layouts of the object a lookup points to. */
  readonly addRelatedListTo: readonly string[];
}

const seg = encodeURIComponent;
export const createField = (api: BuilderApi, object: string, field: NewField): Promise<Design> => api.call('POST', `/builder/fields/${seg(object)}`, field);
export const previewChange = (api: BuilderApi, object: string, name: string, body: JsonObject): Promise<ChangePreview> => api.call('POST', `/builder/fields/${seg(object)}/${seg(name)}/preview-change`, { body });
export const deleteCheck = (api: BuilderApi, object: string, name: string): Promise<DeleteCheck> => api.call('POST', `/builder/fields/${seg(object)}/${seg(name)}/delete-check`, {});
/** `to`: null for blank. */
export const replaceValue = (api: BuilderApi, object: string, name: string, change: { readonly from: string; readonly to: string | null }): Promise<{ readonly count: number }> => api.call('POST', `/builder/fields/${seg(object)}/${seg(name)}/replace-value`, change);
