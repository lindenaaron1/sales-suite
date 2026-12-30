import { useState } from 'react';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { text } from '../../../../../packages/platform/src/reports/body';
import { Button, Combobox, DASHBOARD_PALETTES, Input, Modal, RadioGroup, Textarea } from '../../../ui';

import { Swatches } from '../builder/ChartPanel';
import { paletteOf } from '../model/chart';
import { gridColumns, setGrid } from '../model/dashboard';
import { FolderField, withWords } from '../windows/SaveWindow';
import { useAskToClose, useDiffers } from '../../frame/leave';

export interface PropertiesWindowProps {
  readonly body: JsonObject;
  /** Null: in no folder. */
  readonly folder: string | null;
  readonly onApply: (body: JsonObject) => void;
  readonly onClose: () => void;
}
/** "Edit Dashboard Properties". */
export function PropertiesWindow({ body, folder: first, onApply, onClose }: PropertiesWindowProps) {
  const [label, setLabel] = useState(text(body['title']) ?? '');
  const [description, setDescription] = useState(text(body['description']) ?? '');
  const [folder, setFolder] = useState(first);
  const [columns, setColumns] = useState(gridColumns(body) === 9 ? '9' : '12');
  const [theme, setTheme] = useState(text(body['theme'])?.toLowerCase() === 'dark' ? 'dark' : 'light');
  const [palette, setPalette] = useState(paletteOf(text(body['palette']), 'dashboard'));
  const [tried, setTried] = useState(false);
  const apply = (): void => {
    setTried(true);
    if (!label.trim()) return;
    const next = withWords('dashboard', setGrid(body, Number(columns)), { label: label.trim(), description: description.trim(), folder });
    onApply({ ...next, theme, palette });
  };
  const { close } = useAskToClose(useDiffers(label, description, folder, columns, theme, palette), onClose);
  return (
    <Modal title="Properties" size="medium" requiredNote onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" onClick={apply}>Save</Button></>}>
      <div className="lb-form">
        <Input label="Name" required autoFocus value={label} maxLength={80} error={tried && !label.trim() ? 'Complete this field.' : null} onChange={setLabel} />
        <Textarea label="Description" value={description} maxLength={255} onChange={setDescription} />
        <FolderField kind="dashboard" value={folder} onChange={setFolder} />
        <RadioGroup label="Dashboard Grid Size" options={[{ value: '12', label: '12 columns (recommended)' }, { value: '9', label: '9 columns' }]} value={columns} onChange={setColumns} />
        <RadioGroup label="Dashboard Theme" options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} value={theme} onChange={(t) => setTheme(t as typeof theme)} />
        <div><Combobox label="Dashboard Palette" options={DASHBOARD_PALETTES.map((p) => ({ value: p.name, label: p.label }))} value={palette} onChange={(p) => p && setPalette(paletteOf(p, 'dashboard'))} /><Swatches palette={palette} /></div>
      </div>
    </Modal>
  );
}
