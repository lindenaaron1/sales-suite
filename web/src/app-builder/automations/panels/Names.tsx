import { useState } from 'react';
import { Input } from '../../../ui';
import { apiNameFrom, apiNameProblem } from '../../designs/names';
import type { JsonObject } from '../../engine';
import { useEditor } from '../editor/context';
import { freeName, nameOf, namesIn, text } from '../model/body';
import { renameEverywhere } from '../model/rename';

/** What is wrong with a new API name inside this automation; null when it can be used. */
export function useNameProblem(): (name: string, own: string) => string | null {
  const { body } = useEditor();
  return (name, own) => apiNameProblem(name) ?? (name.toLowerCase() !== own.toLowerCase() && namesIn(body).has(name.toLowerCase()) ? `The API name "${name}" is already used in this automation.` : null);
}

function useRename(): (from: string, to: string) => void {
  const { body, dispatch, state } = useEditor();
  return (from, to) => dispatch({ type: 'edit', body: renameEverywhere(body, from, to), ...(state.selected.length === 1 && state.selected[0] === from && { select: to, renames: true }) });
}

/** A name that was made up follows the label until the person gives one. */
const MADE_UP = /^(Screen|Action|Subflow|Assignment|Decision|Loop|Transform|Collection_Sort|Collection_Filter|Wait_for_Amount_of_Time|Wait_Until_Date|Custom_Error|Create_Records|Update_Records|Get_Records|Delete_Records|Roll_Back_Records|New_Outcome|Resumed|Resumed_Path)(_\d+)*$/;

interface NameInputProps {
  /** The element, the outcome, the component: whatever has the label and the name. */
  readonly owner: JsonObject;
  readonly labels?: { readonly label: string; readonly name: string };
  readonly disabled: boolean;
  readonly onLabel: (label: string) => void;
}
/** Label and API name. A new API name is written wherever the old one is used, when the person leaves the box. */
export function NameInput({ owner, labels = { label: 'Label', name: 'API Name' }, disabled, onLabel }: NameInputProps) {
  const { body } = useEditor();
  const rename = useRename();
  const own = nameOf(owner);
  const label = text(owner['label']);
  const from = apiNameFrom(label);
  const suggested = MADE_UP.test(own) && from && !MADE_UP.test(from) ? freeName(namesIn(body), from) : null;
  return (
    <>
      <Input label={labels.label} required maxLength={255} disabled={disabled} value={label} error={label.trim() ? null : 'Complete this field.'} onChange={onLabel} onBlur={() => { if (suggested) rename(own, suggested); }} />
      <ApiName name={own} shown={suggested ?? own} label={labels.name} disabled={disabled} />
    </>
  );
}

export function ApiName({ name, shown = name, label, disabled }: { readonly name: string; readonly shown?: string; readonly label: string; readonly disabled: boolean }) {
  const problemOf = useNameProblem();
  const rename = useRename();
  // Kept with the name it is for, not with a key: a new box under the pointer would lose the click that left the label.
  const [entry, setEntry] = useState<{ readonly of: string; readonly text: string } | null>(null);
  const typed = entry?.of === name ? entry.text : null;
  const problem = typed === null || typed === name ? null : problemOf(typed, name);
  return <Input label={label} required maxLength={80} disabled={disabled} value={typed ?? shown} error={problem} onChange={(v) => setEntry({ of: name, text: v })} onBlur={() => { if (typed !== null && typed !== name && !problem) rename(name, typed); }} />;
}
