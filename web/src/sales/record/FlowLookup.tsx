import type { Json, JsonObject } from '../../../../packages/platform/src/contracts.js';
import { InlineAlert } from '../../ui';
import { useDescribe, useObject } from '../api/context';
import { RecordLookup } from '../fields/FieldInput';
import { Stencil } from '../ui/Stencil';

/** `LOOKUP_COMPONENT` of the automation engine. */
export const FLOW_LOOKUP = 'flowruntime:lookup';

interface FlowLookupProps {
  /** Its settings and what was chosen, as the server gives them. */
  readonly value: Json;
  readonly error: string | null;
  readonly onChange: (value: JsonObject) => void;
}
/** The Lookup component of an automation's screen. It offers what the lookup field it is set to offers. */
export function FlowLookup({ value, error, onChange }: FlowLookupProps) {
  const now: JsonObject = typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {};
  const words = (name: string): string => (typeof now[name] === 'string' ? now[name] : '');
  const object = words('objectApiName');
  const known = useObject(object);
  const describe = useDescribe(known ? object : null);
  const field = describe?.fields.find((f) => f.name.toLowerCase() === words('fieldApiName').toLowerCase());
  if (!known || (describe && !field)) return <InlineAlert variant="error">{words('label') || 'This lookup'} can&apos;t be shown: its object or field is not there any more.</InlineAlert>;
  if (!field) return <Stencil rows={1} />;
  return (
    <RecordLookup label={words('label')} required={now['required'] === true} disabled={now['disabled'] === true} error={error} object={object} field={field} value={words('recordId') || null} name={words('recordName')}
      onChange={(recordId, recordName) => onChange({ ...now, recordId, recordName })} />
  );
}
