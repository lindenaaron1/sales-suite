import { useSession } from '../sales/api/context';
import { Combobox, type FieldProps } from '../ui';
import { useNames } from './names';

export interface PeoplePickerProps extends FieldProps {
  readonly value: string | null;
  readonly onChange: (id: string | null) => void;
  /** The words for "nobody chosen", as an entry of its own at the top. */
  readonly none?: string;
  readonly autoFocus?: boolean;
}

/** Everybody who can sign in, found by typing a part of the name. A person who was switched off is only named where they are chosen already. */
export function PeoplePicker({ value, onChange, none, ...p }: PeoplePickerProps) {
  const { user } = useSession();
  const names = useNames();
  const people = (names.data ?? []).filter((n) => n.active || n.id === value).map((n) => ({ value: n.id, label: n.id === user.id ? `${n.name} (you)` : n.name }));
  return <Combobox {...p} searchable placeholder={none ?? 'Search people...'} noneOption={none} options={people} value={value} error={p.error ?? names.error} onChange={onChange} />;
}
