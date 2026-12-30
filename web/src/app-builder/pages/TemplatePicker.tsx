import { useId } from 'react';
import { Icon } from '../../ui';
import type { TemplateDef } from '../engine';

/** A small picture of a template's regions. */
export function TemplatePicture({ template }: { readonly template: TemplateDef }) {
  const rows = [...new Set(template.regions.map((r) => r.row))].sort((a, b) => a - b);
  const side = template.regions.find((r) => r.name === 'sidebar');
  // The home page's sidebar stands beside every row on its left.
  const tall = side && rows.length > 1 && rows.every((n) => template.regions.filter((r) => r.row === n && r !== side).reduce((sum, r) => sum + r.columns, 0) + side.columns <= 12);
  return (
    <div className="lb-template-picture" role="img" aria-label={template.regions.map((r) => r.label).join(', ')}>
      {template.regions.map((r) => {
        const row = rows.indexOf(r.row) + 1;
        const before = template.regions.filter((x) => x.row === r.row && !(tall && x === side)).slice(0, template.regions.filter((x) => x.row === r.row && !(tall && x === side)).indexOf(r)).reduce((sum, x) => sum + x.columns, 0);
        const place = tall && r === side ? { gridColumn: `${13 - r.columns} / span ${r.columns}`, gridRow: `1 / span ${rows.length}` } : { gridColumn: `${before + 1} / span ${r.columns}`, gridRow: row };
        return <span key={r.name} className={r.row === 0 && r.columns === 12 && rows.length > 1 ? 'lb-template-low' : undefined} style={place} />;
      })}
    </div>
  );
}

interface TemplatePickerProps {
  readonly templates: readonly TemplateDef[];
  readonly value: string | null;
  readonly onChange: (name: string) => void;
}
/** "STANDARD (18)": the templates at the left, the chosen one's picture and words at the right. */
export function TemplatePicker({ templates, value, onChange }: TemplatePickerProps) {
  const chosen = templates.find((t) => t.name === value);
  return (
    <Picker heading={`STANDARD (${templates.length})`} items={templates.map((t) => ({ id: t.name, label: t.label, devices: t.formFactors }))} value={value} onChange={onChange}>
      {chosen ? <><TemplatePicture template={chosen} /><h3>{chosen.label}</h3><p>{chosen.description}</p></> : <p className="lb-weak">Choose a template to see it.</p>}
    </Picker>
  );
}

interface PickerProps {
  readonly heading: string;
  readonly items: readonly { readonly id: string; readonly label: string; readonly devices?: TemplateDef['formFactors'] }[];
  readonly value: string | null;
  readonly onChange: (id: string) => void;
  /** About the chosen one. */
  readonly children: React.ReactNode;
}
export function Picker({ heading, items, value, onChange, children }: PickerProps) {
  const group = useId();
  return (
    <div className="lb-picker">
      <fieldset>
        <legend>{heading}</legend>
        {items.map((i) => (
          <label key={i.id} className={i.id === value ? 'lb-picker-on' : undefined}>
            <input type="radio" name={group} checked={i.id === value} onChange={() => onChange(i.id)} /><span>{i.label}</span>{i.devices ? <span className="lb-devices"><Icon name="utility:desktop" size="xx-small" title={i.devices} />{i.devices === 'Desktop' ? null : <Icon name="utility:phone_portrait" size="xx-small" />}</span> : null}
          </label>
        ))}
      </fieldset>
      <div className="lb-picker-about">{children}</div>
    </div>
  );
}
