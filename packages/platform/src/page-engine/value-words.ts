import type { DesignKind } from '../contracts.js';
import { partLabel } from './catalogue/index.js';
import { sectionLabel } from './parts.js';
import type { PropertyDef } from './types.js';

/** What a person calls the things that a page names. */
export interface PartNames {
  /** The label of a field: of the page's object, or of `object`; null when the object isn't known. */
  field(path: string, object?: string | null): string;
  design(kind: DesignKind, name: string): string;
  /** A related list such as `Contact.AccountId`. */
  list(name: string): string;
}

/** Lists of some kinds keep an item as data, such as a shortcut of the Launchpad or a filter. */
function dataWords(value: string, names: PartNames): string {
  let data: unknown;
  try {
    data = JSON.parse(value);
  } catch {
    return value;
  }
  if (typeof data !== 'object' || data === null) return value;
  const { field, operator, value: against, label } = data as { readonly field?: unknown; readonly operator?: unknown; readonly value?: unknown; readonly label?: unknown };
  if (typeof field === 'string') return [names.field(field, null), typeof operator === 'string' ? operator.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase() : '', String(against ?? '')].filter(Boolean).join(' ');
  if (typeof label === 'string' && label !== '') return label;
  return Object.values(data).filter((v) => typeof v === 'string' || typeof v === 'number').join(', ');
}

/** The value of a component's setting as the person chose it. */
export function valueWords(def: PropertyDef | undefined, value: string, names: PartNames): string {
  if (value === '') return '';
  const choice = def?.choices?.find((c) => c.value === value)?.label;
  if (choice) return choice;
  switch (def?.kind) {
    case 'checkbox': return value === 'true' ? 'Yes' : 'No';
    case 'richText': return value.replace(/<[^<>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    case 'field': case 'lookupField': case 'fieldList': return names.field(value, def.object);
    case 'relatedField': case 'relatedFields': return names.field(value, null);
    case 'parentRecord': return value === 'Record.Id' ? 'This record' : names.field(value);
    case 'object': case 'objects': return names.design('object', value);
    case 'report': case 'dashboard': case 'flow': case 'listView': return names.design(def.kind, value);
    case 'action': case 'actions': case 'createAction': case 'updateAction': return names.design('quickAction', value);
    case 'relatedList': return names.list(value);
    case 'relatedFilters': case 'launchItems': case 'flowInputs': return dataWords(value, names);
    case 'label': return partLabel(value);
    default: return sectionLabel(partLabel(value));
  }
}
