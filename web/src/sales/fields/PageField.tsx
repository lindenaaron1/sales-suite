import { useEffect } from 'react';
import type { DescribeView, RecordView } from '../../../../packages/platform/src/api.js';
import { RecordField } from '../../ui';
import { fieldNamed } from '../api/context';
import { partsOfField } from './draft';
import type { RecordEdit } from './edit';
import { FieldInput, type FieldInputProps } from './FieldInput';
import { FieldValue, PathValue } from './FieldValue';
import { isOwner, labelOf, mayEdit } from './kinds';
import { useActions } from '../record/actions';
import { useMayGive } from '../record/give';

export interface PageFieldProps {
  readonly describe: DescribeView;
  readonly record: RecordView;
  /** A field, or a path through a lookup, which is only shown. */
  readonly path: string;
  readonly edit: RecordEdit | null;
  readonly required?: boolean;
  readonly readOnly?: boolean;
}

function OpenField({ edit, ...input }: Omit<FieldInputProps, 'draft'> & { readonly edit: RecordEdit }) {
  const { draft, draw } = edit;
  const { field } = input;
  useEffect(() => draw(partsOfField(field)), [draw, field]);
  return <div className={partsOfField(field).some(draft.changed) ? 'dl-editing dl-editing_changed' : 'dl-editing'}><FieldInput {...input} draft={draft} /></div>;
}

/** One field of a record page: its value with the pencil, or its control while the page is being edited. */
export function PageField({ describe, record, path, edit, required = false, readOnly = false }: PageFieldProps) {
  const field = fieldNamed(describe, path);
  const mayGive = useMayGive();
  const { owner } = useActions();
  if (!field) {
    // A field the person may not see is left out; one of a looked-up record is only shown.
    return path.includes('.') && record.display[path] !== undefined ? <RecordField label={labelOf(describe, path)}><PathValue record={record} path={path} short={false} /></RecordField> : null;
  }
  const may = edit !== null && edit.can && !readOnly && mayEdit(describe, field);
  const open = may && !isOwner(describe, field);
  if (edit?.active && open) {
    return <OpenField describe={describe} field={field} edit={edit} required={required} recordId={record.id} autoFocus={edit.first === path} />;
  }
  const give = edit !== null && !edit.active && isOwner(describe, field) && mayGive(record);
  return (
    <RecordField label={field.label} helpText={field.helpText ?? undefined} button={give ? { icon: 'utility:user', label: 'Change Owner', onClick: () => owner(record.object, [record.id]) } : undefined} onEdit={open && !edit.active ? () => edit.start(path) : undefined}>
      <FieldValue field={field} record={record} />
    </RecordField>
  );
}
