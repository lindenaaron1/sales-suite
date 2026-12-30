import { useState } from 'react';
import { Button, Combobox, Modal, useToast } from '../../ui';
import type { OpenDesign } from '../api/client';
import { partName } from '../designs/names';
import type { Design } from '../engine';
import { SaveError, useSaveDesign } from './shared';

/** The layout an object uses for its records: the one it names, else the first by label, which is the rule of the server. */
export function layoutInUse(assigned: unknown, layouts: readonly Pick<Design, 'name' | 'label' | 'activeVersion'>[]): string | null {
  const active = layouts.filter((l) => l.activeVersion !== null);
  const found = active.find((l) => partName(l.name) === assigned) ?? [...active].sort((a, b) => a.label.localeCompare(b.label))[0];
  return found ? partName(found.name) : null;
}

interface AssignmentProps {
  /** The object's own design, which names its layouts. */
  readonly design: OpenDesign;
  readonly names: 'layoutAssignment' | 'compactLayoutAssignment';
  readonly title: string;
  readonly about: string;
  readonly label: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly now: string | null;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}
/** Chooses which layout the object uses. */
export function AssignmentWindow({ design, names, title, about, label, options, now, onClose, onSaved }: AssignmentProps) {
  const toast = useToast();
  const { busy, error, save } = useSaveDesign();
  const [chosen, setChosen] = useState(now);
  const submit = (): void => {
    if (!chosen) return;
    save({ kind: 'object', name: design.name, label: design.label, body: { ...design.body, [names]: chosen }, baseVersion: design.version, summary: `${label}: ${options.find((o) => o.value === chosen)?.label ?? chosen}` }, () => {
      toast({ variant: 'success', title: `The ${label.toLowerCase()} was saved.` });
      onSaved();
    });
  };
  return (
    <Modal title={title} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={busy || !chosen || (chosen === now && design.body[names] === chosen)} onClick={submit}>Save</Button></>}>
      <SaveError error={error} />
      <p>{about}</p>
      <Combobox label={label} required options={options} value={chosen} onChange={(v) => v && setChosen(v)} />
    </Modal>
  );
}
