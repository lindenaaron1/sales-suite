import { useState } from 'react';
import { Button, Combobox, Modal } from '../../../ui';
import { changeTemplate, suggestedRegions, templateNamed, templatesToChangeTo, type PageBody } from '../../engine';
import { TemplatePicker, TemplatePicture } from '../TemplatePicker';

/** "Templates": another arrangement for the same components, then where each old region goes. */
export function ChangeTemplate({ page, onClose, onDone }: { readonly page: PageBody; readonly onClose: () => void; readonly onDone: (next: PageBody) => void }) {
  const [template, setTemplate] = useState<string | null>(null);
  const [regions, setRegions] = useState<Readonly<Record<string, string>> | null>(null);
  const old = templateNamed(page.template.name);
  const next = template === null ? undefined : templateNamed(template);
  const filled = page.flexiPageRegions.filter((r) => r.type === 'Region' && r.itemInstances.length > 0);
  const choose = (): void => {
    if (!template) return;
    if (filled.length === 0) onDone(changeTemplate(page, template));
    else setRegions(suggestedRegions(page, template));
  };
  if (!regions || !next) {
    return (
      <Modal title="Templates" size="medium" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" disabled={!template} onClick={choose}>{filled.length ? 'Next' : 'Done'}</Button></>}>
        <div className="lb-steps lb-steps_tall lb-form">
          <TemplatePicker templates={templatesToChangeTo(page.type, page.template.name)} value={template} onChange={setTemplate} />
          <p className="lb-weak">The template the page uses now is not in this list, and neither are templates that don't fit the sizes of screen this page is for.</p>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title="Map Regions" size="medium" onClose={onClose} footerStart={<Button onClick={() => setRegions(null)}>Back</Button>} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="brand" onClick={() => onDone(changeTemplate(page, next.name, regions))}>Done</Button></>}>
      <p>Choose where the components of each region go in "{next.label}".</p>
      <div className="lb-map lb-steps lb-steps_tall">
        <div className="lb-form">
          {filled.map((r) => (
            <Combobox key={r.name} label={`${old?.regions.find((x) => x.name === r.name)?.label ?? r.name} (${r.itemInstances.length} ${r.itemInstances.length === 1 ? 'component' : 'components'})`} options={next.regions.map((x) => ({ value: x.name, label: x.label }))} value={regions[r.name] ?? null} onChange={(v) => v && setRegions({ ...regions, [r.name]: v })} />
          ))}
        </div>
        <TemplatePicture template={next} />
      </div>
    </Modal>
  );
}
