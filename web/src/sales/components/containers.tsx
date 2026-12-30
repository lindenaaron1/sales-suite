import { useEffect, useState } from 'react';
import type { ComponentInstance } from '../../../../packages/platform/src/contracts.js';
import { fieldSection, firstPart, flagOf, partsOf, regionNamed, textOf, type Part } from '../../../../packages/platform/src/page-engine/index.js';
import { PartOfPage, useParts } from '../../lib/unsaved';
import { Accordion, Card, Section, Tabs } from '../../ui';
import { fieldNamed } from '../api/context';
import { partsOfField } from '../fields/draft';
import { requiredParts } from '../fields/LayoutForm';
import { PageField } from '../fields/PageField';
import { labelOf } from '../fields/kinds';
import { usePage, type PageScope } from '../page/context';
import { FieldItems, Items, shows } from '../page/Items';
import type { ComponentProps, DrawnComponent } from '../page/types';

/** A part with nothing in it but components this person can't have, such as the activities of somebody without Sales. */
function isClosed(page: PageScope, part: Part): boolean {
  const inside = regionNamed(page.body, part.body)?.itemInstances.flatMap((i) => i.componentInstance ?? []) ?? [];
  return page.mode === 'run' && inside.length > 0 && inside.every((c) => !page.registry.has(c.componentName));
}

/** The open part of a tabset or accordion: the Builder's choice on its canvas, the person's own on a page. */
function useOpenPart(component: ComponentInstance): { readonly parts: readonly Part[]; readonly open: string | null; readonly choose: (id: string | null) => void } {
  const page = usePage();
  const parts = partsOf(page.body, component).filter((p) => shows(page, p.visibilityRule) && !isClosed(page, p));
  const [own, setOwn] = useState<string | null | undefined>(undefined);
  const start = firstPart(page.body, component)?.identifier ?? null;
  const asked = page.hooks.openPart?.(component);
  const wanted = asked ?? (own === undefined ? start : own);
  const open = wanted === null || parts.some((p) => p.identifier === wanted) ? wanted : parts[0]?.identifier ?? null;
  const choose = (id: string | null): void => {
    setOwn(id);
    const part = parts.find((p) => p.identifier === id);
    if (part) page.hooks.onOpenPart?.(component, part);
  };
  return { parts, open, choose };
}

/** The tabs or sections with what they hold. One that is closed stays on the page while something typed in it is not saved. */
function useContents(component: ComponentInstance, parts: readonly Part[]) {
  const partOf = useParts();
  return parts.map((p) => {
    const { part, has } = partOf(p.identifier);
    return { id: p.identifier, label: p.label, keep: has(), content: <PartOfPage part={part}><Items name={p.body} label={p.label} kind="part" owner={component} /></PartOfPage> };
  });
}

function TabsComponent({ component }: ComponentProps) {
  const { mode } = usePage();
  const { parts, open, choose } = useOpenPart(component);
  const tabs = useContents(component, parts);
  const label = textOf(component, 'label');
  if (!parts.length || open === null) return mode === 'edit' ? <Card title={label || 'Tabs'}>Add a tab to this component.</Card> : null;
  return (
    <Card flush className="dl-tabs">
      <Tabs label={label || 'Tabs'} value={open} onChange={choose} tabs={tabs} />
    </Card>
  );
}

function AccordionComponent({ component }: ComponentProps) {
  const page = usePage();
  const { parts, open, choose } = useOpenPart(component);
  const sections = useContents(component, parts);
  const several = flagOf(component, 'allowMultipleSectionsOpen');
  const [others, setOthers] = useState<readonly string[]>([]);
  const all = [...(open ? [open] : []), ...others.filter((id) => id !== open)];
  const change = (next: readonly string[]): void => {
    const added = next.find((id) => !all.includes(id));
    if (!several) { choose(added ?? null); return; }
    setOthers(next.filter((id) => id !== open));
    if (open && !next.includes(open)) choose(null);
    if (added && page.mode === 'edit') choose(added);
  };
  return (
    <Card flush className="dl-accordion">
      <Accordion multiple={several} open={all} onChange={change} sections={sections} />
    </Card>
  );
}

function FieldSectionComponent({ component }: ComponentProps) {
  const page = usePage();
  const { body, describe, record, edit } = page;
  const section = fieldSection(body, component);
  const [open, setOpen] = useState(!section.collapsed);
  const shown = section.columns.flatMap((c) => c.spots).flatMap((s) => (s.kind === 'space' || !shows(page, s.visibilityRule) ? [] : [s]));
  const requiredKey = shown.filter((s) => s.behavior === 'required').map((s) => s.field).join(',');
  const { require, draft } = edit;
  useEffect(() => (describe ? require(requiredKey.split(',').flatMap((name) => requiredParts(describe, name, false))) : undefined), [describe, requiredKey, require]);
  const wrong = describe !== null && shown.some((s) => {
    const field = fieldNamed(describe, s.field);
    return field && partsOfField(field).some((part) => draft.errors.fields[part]);
  });
  useEffect(() => { if (wrong) setOpen(true); }, [wrong]);
  if (!describe || !record) return null;
  const labelFor = (field: string): string => labelOf(describe, field);
  const fields = (
    <div className={section.columns.length > 1 ? 'dl-columns dl-columns_2' : 'dl-columns'}>
      {section.columns.map((c, i) => (
        <div key={c.facet} className="dl-column">
          <FieldItems name={c.facet} label={`Column ${i + 1}`} owner={component} spots={c.spots} labelOf={labelFor}
            draw={(s) => (s.kind === 'space' ? <div className="dl-blank" aria-hidden="true" /> : <PageField describe={describe} record={record} path={s.field} edit={edit} required={s.behavior === 'required'} readOnly={s.behavior === 'readonly'} />)} />
        </div>
      ))}
    </div>
  );
  // On a page of their own, field sections stand on a white card; inside a tab the tab is the card.
  return (
    <div className="dl-field-section">
      {section.showHeader ? <Section title={section.label} open={page.mode === 'edit' || open} onToggle={page.mode === 'edit' ? undefined : setOpen}>{fields}</Section> : fields}
    </div>
  );
}

export const CONTAINERS: readonly DrawnComponent[] = [
  { name: 'flexipage:tabset', draw: TabsComponent, holds: true },
  { name: 'flexipage:accordion', draw: AccordionComponent, holds: true },
  { name: 'flexipage:fieldSection', draw: FieldSectionComponent, holds: true },
];
