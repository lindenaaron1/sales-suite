import type { FieldDef } from '../../engine';
import { fieldType, type ValueType } from '../flow';

export const YES_NO_TYPE: ValueType = { type: 'boolean', collection: false };
export const typeOfField = (f: FieldDef | undefined): ValueType | null => (f ? { type: fieldType(f), collection: false } : null);
export const choicesOf = (f: FieldDef | undefined): readonly { readonly value: string; readonly label: string }[] | null => f?.picklist?.filter((v) => v.active !== false).map((v) => ({ value: v.value, label: v.label })) ?? null;
