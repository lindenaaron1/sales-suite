import type { FieldDef } from '../../../../packages/platform/src/contracts.js';
import { linesIn } from '../../../../packages/platform/src/page-engine/index.js';
import { TextCombobox } from '../../ui';
import { useSession } from '../api/context';
import type { Draft } from './draft';

/** The text in the Builder that holds the usual words for the subject of an activity. */
const SUBJECTS: Readonly<Record<string, string>> = { Task: 'Subjects_Task', Event: 'Subjects_Event' };
export const isSubject = (object: string, field: string): boolean => field === 'Subject' && Object.hasOwn(SUBJECTS, object);

/** Subject offers its usual words but takes any text. */
export function SubjectInput({ draft, object, field, required }: { readonly draft: Draft; readonly object: string; readonly field: FieldDef; readonly required: boolean }) {
  const { labels } = useSession();
  return <TextCombobox label={field.label} required={required} suggestions={linesIn(labels, SUBJECTS[object]!)} value={String(draft.values['Subject'] ?? '')} onChange={(v) => draft.set('Subject', v)} maxLength={255} error={draft.errors.fields['Subject'] ?? null} />;
}
