import { useState } from 'react';
import { Badge, Button, Modal, SearchInput } from '../../../ui';
import { NewFieldWindow } from '../../objects/fields/NewFieldWindow';
import type { ImportFieldsView, Mapping } from '../api';

export interface FieldPickerProps {
  readonly object: string;
  readonly column: string;
  readonly samples: readonly string[];
  readonly fields: ImportFieldsView['fields'];
  readonly mapping: Mapping;
  /** Asks for the fields again, after one was made. */
  readonly onReload: () => void;
  readonly onPick: (field: string | null) => void;
  readonly onClose: () => void;
}

/** "Map Your Field": every field the column can go to, with a search. */
export function FieldPicker({ object, column, samples, fields, mapping, onReload, onPick, onClose }: FieldPickerProps) {
  const [find, setFind] = useState('');
  const [making, setMaking] = useState(false);
  const now = mapping.find((m) => m.column === column)?.field ?? null;
  const words = find.trim().toLowerCase();
  const shown = fields.filter((f) => !words || f.label.toLowerCase().includes(words) || f.name.toLowerCase().includes(words)).sort((a, b) => a.label.localeCompare(b.label));
  if (making) return <NewFieldWindow object={object} onClose={() => setMaking(false)} onMade={(name) => { onReload(); onPick(name); }} />;
  return (
    <Modal title="Map Your Field" onClose={onClose} tagline={samples.length ? `Column "${column}", for example: ${samples.join(', ')}` : `Column "${column}"`}
      footerStart={<Button onClick={() => setMaking(true)}>New Field</Button>}
      footer={<><Button onClick={onClose}>Cancel</Button>{now ? <Button onClick={() => onPick(null)}>Don't Import This Column</Button> : null}</>}>
      <SearchInput label="Search fields" placeholder="Search fields..." autoFocus value={find} onChange={setFind} onSearch={() => { if (shown.length === 1) onPick(shown[0]!.name); }} />
      <ul className="dt-pick">
        {shown.map((f) => {
          const other = mapping.find((m) => m.field === f.name && m.column !== column);
          return (
            <li key={f.name}>
              <button type="button" aria-pressed={f.name === now} onClick={() => onPick(f.name)}>
                <span><strong>{f.label}</strong> <span className="dt-weak">{f.name}{other ? `, now taken from "${other.column}"` : ''}</span></span>
                <span className="dt-badges">{f.required ? <Badge>Required</Badge> : null}{f.guarded ? <Badge tone="warning">Asks before it is changed</Badge> : null}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {shown.length === 0 ? <p className="dt-weak">No field matches.</p> : null}
    </Modal>
  );
}
