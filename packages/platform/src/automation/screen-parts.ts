import type { FlowScreenField } from './metadata.js';
import { addressPart, emailPart, phonePart } from './screen-inputs.js';
import { lookupPart } from './screen-lookup.js';
import { partInput, type PartDesign, type ScreenPart } from './screen-part.js';
import { tablePart } from './screen-table.js';
import { uploadPart } from './screen-upload.js';
import type { ValueType } from './types.js';

const PARTS = new Map([lookupPart, emailPart, phonePart, addressPart, uploadPart, tablePart].map((p) => [p.extension.toLowerCase(), p]));

export const partOf = (field: Pick<FlowScreenField, 'extensionName'>): ScreenPart | null => PARTS.get(field.extensionName?.toLowerCase() ?? '') ?? null;

/** The type of `My_Component.output`. The component's own settings can be read as well. */
export function partType(part: ScreenPart, field: FlowScreenField, name: string, design: PartDesign): ValueType | null {
  return part.outputType(field, name, design) ?? (partInput(field, name) ? { type: 'any', collection: false } : null);
}
